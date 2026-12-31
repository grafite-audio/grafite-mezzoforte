#!/usr/bin/env python3
"""Make the pictures of the documents, from the real editor.

    python3 tools/screenshots.py [--chrome PATH]

It needs Playwright, Pillow and Chrome, and writes docs/images. The music is that of the samples.
"""
import argparse
import io
import subprocess
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from grafite_mezzoforte import server as mezzoforte  # noqa: E402

IMAGES = ROOT / "docs/images"
# A piano piece as a MIDI file: right and left hand in a track each.
MIDI = """
const [root] = process.argv.slice(1);
const {readFileSync, writeFileSync} = await import("node:fs");
const {parseDocument} = await import(root + "/web/model/document.js");
const {measureContexts, staffList, timeline, voiceFinder} = await import(root + "/web/model/music.js");
const score = parseDocument(readFileSync(root + "/web/samples/small-waltz.mezzo", "utf8"));
const find = voiceFinder(score), key = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11}, ticks = ([n, d]) => Math.round(n / d * 1920);
const bytes = (value, count) => Array.from({length: count}, (_, i) => value >> 8 * (count - 1 - i) & 255);
const chunk = (name, data) => [...Buffer.from(name), ...bytes(data.length, 4), ...data];
const variable = value => value > 127 ? [value >> 7 | 128, value & 127] : [value];
const tracks = staffList(score).map((staff, row) => {
  const events = row ? [] : [[0, 0, [0xFF, 0x58, 4, 3, 2, 24, 8]], [0, 0, [0xFF, 0x59, 2, 1, 0]]];
  let start = 0;
  for (const context of measureContexts(score)) {
    for (const {event, onset, duration} of timeline(find(context.id, staff.id, 1)?.events ?? [], context.length))
      for (const {step, alter, octave} of event.notes ?? []) {
        const pitch = 12 * (octave + 1) + key[step] + alter, at = start + ticks(onset);
        events.push([at, 2, [0x90 | row, pitch, 80]], [at + ticks(duration) - 10, 1, [0x80 | row, pitch, 0]]);
      }
    start += ticks(context.length);
  }
  let now = 0;
  const data = events.sort((a, b) => a[0] - b[0] || a[1] - b[1]).flatMap(([at, , message]) => { const wait = variable(at - now); now = at; return [...wait, ...message]; });
  return chunk("MTrk", [...data, 0, 0xFF, 0x2F, 0]);
});
process.stdout.write(Buffer.from([...chunk("MThd", [0, 1, 0, tracks.length, ...bytes(480, 2)]), ...tracks.flat()]));
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--chrome")
    options = parser.parse_args()
    IMAGES.mkdir(parents=True, exist_ok=True)
    midi = subprocess.run(["node", "--input-type=module", "-e", MIDI, str(ROOT)], check=True, capture_output=True).stdout
    server = ThreadingHTTPServer(("127.0.0.1", 0), mezzoforte.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    launch = {"executable_path": options.chrome} if options.chrome else {"channel": "chrome"}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--no-sandbox"], **launch)

        def editor(width, height, sample):
            page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=2)
            page.on("dialog", lambda dialog: dialog.accept())
            page.goto(f"http://127.0.0.1:{server.server_port}/")
            page.wait_for_selector("#start-dialog[open]")
            page.select_option("#start-sample", sample)
            page.wait_for_timeout(600)
            return page

        def click_note(page, name):
            # The page takes the clicks: aim at the head of the note.
            box = page.locator(f".page [data-id={name}] path").first.bounding_box()
            page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

        def save(page, name):
            page.wait_for_timeout(300)
            picture = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
            picture.quantize(128, dither=Image.Dither.NONE).save(IMAGES / f"{name}.png", optimize=True)
            print(name, (IMAGES / f"{name}.png").stat().st_size // 1024, "KB")
            page.close()

        page = editor(1360, 850, "small-waltz")
        page.locator("#palette-groups button").nth(1).click()
        click_note(page, "e7")
        page.keyboard.down("Shift")
        click_note(page, "e9")
        page.keyboard.up("Shift")
        save(page, "editor")

        page = editor(1360, 850, "twinkle")
        click_note(page, "e9")
        page.keyboard.press("n")
        save(page, "song")

        page = editor(1360, 850, "small-waltz")
        page.set_input_files("#file", {"name": "Small Waltz.mid", "mimeType": "audio/midi", "buffer": midi})
        page.wait_for_selector("#midi-dialog[open]")
        save(page, "midi")
        browser.close()
    server.shutdown()


if __name__ == "__main__":
    main()
