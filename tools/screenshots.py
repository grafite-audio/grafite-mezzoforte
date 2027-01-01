#!/usr/bin/env python3
"""Make the pictures of the documents, from the real editor.

    python3 tools/screenshots.py [--chrome PATH]

It needs Playwright, Pillow and Chrome, and writes docs/images. It also goes through the first
score of the user guide, and stops if a step does not do what the guide says.
"""
import argparse
import io
import json
import subprocess
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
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


AMBER, DARK = (233, 179, 97), (14, 17, 20)
PALETTES = {"notes": 0, "signs": 1, "text": 2, "measures": 3}


class Editor:
    """One window of the editor, and the pictures taken from it."""

    def __init__(self, browser, url, sample=None, size=(1360, 850)):
        self.page = browser.new_page(viewport={"width": size[0], "height": size[1]}, device_scale_factor=2)
        self.page.on("dialog", lambda dialog: dialog.accept())
        # Saving downloads the file instead of asking where.
        self.page.add_init_script("delete window.showSaveFilePicker; delete window.showOpenFilePicker")
        self.page.goto(url)
        self.page.wait_for_selector("#start-dialog[open]")
        if sample:
            self.page.select_option("#start-sample", sample)
            self.page.wait_for_timeout(600)

    def type(self, *keys):
        for key in keys:
            self.page.keyboard.press(key)

    def box(self, selector, number=0):
        self.page.locator(selector).nth(number).scroll_into_view_if_needed()
        box = self.page.locator(selector).nth(number).bounding_box()
        return box["x"], box["y"], box["width"], box["height"]

    def click_note(self, name, shift=False):
        # The page takes the clicks: aim at the head of the note.
        x, y, width, height = self.box(f".page [data-id={name}] path")
        if shift:
            self.page.keyboard.down("Shift")
        self.page.mouse.click(x + width / 2, y + height / 2)
        if shift:
            self.page.keyboard.up("Shift")

    def palette(self, name):
        button = self.page.locator("#palette-groups button").nth(PALETTES[name])
        if button.get_attribute("aria-pressed") != "true":
            button.click()

    def tab(self, name):
        self.page.locator("#properties button", has_text=name).first.click()

    def saved(self):
        with self.page.expect_download() as info:
            self.page.keyboard.press("Control+s")
        return json.loads(Path(info.value.path()).read_text("utf-8"))

    def picture(self, name, region=None, marks=()):
        """`region` is [x, y, width, height]; `marks` are points to number."""
        self.page.wait_for_timeout(300)
        clip = region and dict(zip(("x", "y", "width", "height"), region))
        image = Image.open(io.BytesIO(self.page.screenshot(clip=clip) if clip else self.page.screenshot())).convert("RGB")
        draw, font = ImageDraw.Draw(image), ImageFont.load_default(26)
        for number, (x, y) in enumerate(marks, 1):
            x, y = x * 2, y * 2
            draw.ellipse((x - 22, y - 22, x + 22, y + 22), fill=AMBER, outline=DARK, width=4)
            draw.text((x, y), str(number), fill=DARK, font=font, anchor="mm")
        file = IMAGES / f"{name}.png"
        file.parent.mkdir(parents=True, exist_ok=True)
        image.quantize(128, dither=Image.Dither.NONE).save(file, optimize=True)
        print(f"{name}: {image.width} x {image.height}, {file.stat().st_size // 1024} KB")

    def close(self):
        self.page.close()


def readme_pictures(window):
    editor = window("small-waltz")
    editor.palette("signs")
    editor.click_note("e7")
    editor.click_note("e9", shift=True)
    editor.picture("editor")
    editor.close()

    editor = window("twinkle")
    editor.click_note("e9")
    editor.type("n")
    editor.picture("song")
    editor.close()

    midi = subprocess.run(["node", "--input-type=module", "-e", MIDI, str(ROOT)], check=True, capture_output=True).stdout
    editor = window("small-waltz")
    editor.page.set_input_files("#file", {"name": "Small Waltz.mid", "mimeType": "audio/midi", "buffer": midi})
    editor.page.wait_for_selector("#midi-dialog[open]")
    editor.picture("midi")
    editor.close()


def first_score(window):
    """The first score of the user guide, step by step. What the guide promises must happen."""
    editor = window()
    page = editor.page
    page.click("[data-template=single]")
    page.fill("#start-title-text", "Au clair de la lune")
    page.fill("#start-composer", "French song")
    page.select_option("#start-key", "1")
    page.fill("#start-measures", "4")
    editor.picture("guide/new-score", editor.box("#start-dialog"))
    page.click("#start-create")
    page.wait_for_timeout(300)

    editor.type("n", "5", "g", "g", "g", "a")
    editor.picture("guide/writing", (0, 0, 1360, 420))
    editor.type("6", "b", "a", "5", "g", "b", "a", "a", "7", "g", "Escape")
    notes = [event["id"] for voice in editor.saved()["voices"] for event in voice["events"]]
    assert len(notes) == 11, notes

    editor.click_note(notes[0])
    page.keyboard.press("l")
    page.keyboard.type("Au clair de la lu-ne, mon a-mi Pier-rot")
    editor.picture("guide/lyrics", (300, 200, 770, 160))
    editor.type("Enter")
    for note, chord in ((0, "G"), (5, "D7"), (6, "G"), (8, "D7"), (10, "G")):
        editor.click_note(notes[note])
        page.keyboard.press("h")
        page.keyboard.type(chord)
        editor.type("Enter")

    editor.click_note(notes[0])
    editor.click_note(notes[3], shift=True)
    editor.type("s")
    editor.click_note(notes[0])
    editor.palette("signs")
    page.get_by_role("button", name="Dynamic p", exact=True).click()
    editor.picture("guide/first-score", (0, 0, 1360, 420))

    score = editor.saved()
    events = [event for voice in score["voices"] for event in voice["events"]]
    assert "".join(event["notes"][0]["step"] for event in events) == "GGGABAGBAAG"
    assert [event["dur"] for event in events] == [[1, 4]] * 4 + [[1, 2]] * 2 + [[1, 4]] * 4 + [[1, 1]]
    assert [event["lyrics"][0]["text"] for event in events] == ["Au", "clair", "de", "la", "lu", "ne,", "mon", "a", "mi", "Pier", "rot"], [event.get("lyrics") for event in events]
    assert len(score["measures"]) == 4
    assert sorted(mark["text"] for mark in score["marks"]) == ["D7", "D7", "G", "G", "G", "p"], score["marks"]
    assert [(span["type"], span["from"], span["to"]) for span in score["spans"]] == [("slur", notes[0], notes[3])]
    editor.close()


def guide_pictures(window):
    editor = window("small-waltz")
    left, right, status = editor.box("#palette"), editor.box("#properties"), editor.box(".statusbar")
    editor.picture("guide/window", marks=[(24, 66), (420, 44), (left[0] + left[2] - 14, 76), (640, 130), (right[0] + right[2] - 16, 100), (680, status[1] + status[3] / 2)])
    editor.close()

    editor = window("small-study")
    editor.palette("notes")
    editor.picture("guide/voices", (212, 180, 740, 330))
    editor.close()

    editor = window("small-waltz")
    editor.click_note("e6")
    editor.palette("measures")
    editor.picture("guide/measures", (0, 55, 1075, 500))
    editor.close()

    editor = window("small-waltz")
    x, y, width, height = editor.box('.page [data-id="s1"]')
    # Beside the notes of the second measure and of the fourth, which has the menu.
    editor.page.mouse.click(x + width * 0.31, y - 12)
    for _ in range(2):
        editor.type("Shift+ArrowRight")
    editor.page.mouse.click(x + width * 0.72, y + height + 12, button="right")
    editor.picture("guide/menu", (212, 180, 1148, 480))
    assert "Measures 2 to 4" in editor.page.inner_text("#selection"), editor.page.inner_text("#selection")
    editor.close()

    editor = window("small-waltz")
    for sample in ("twinkle", "ode-to-joy"):
        editor.page.evaluate("document.querySelector('[data-command=new]').click()")
        editor.page.select_option("#start-sample", sample)
        editor.page.wait_for_timeout(400)
    editor.click_note("e1")
    editor.type("ArrowUp")
    editor.type("Alt+PageUp")
    editor.page.wait_for_timeout(200)
    editor.picture("guide/scores", (0, 0, 1360, 420))
    editor.close()

    editor = window()
    editor.page.click("[data-template=quartet]")
    editor.page.click("#start-create")
    editor.page.wait_for_timeout(300)
    editor.tab("Score")
    editor.picture("guide/instruments", (282, 55, 1078, 420))
    editor.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--chrome")
    options = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", 0), mezzoforte.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    launch = {"executable_path": options.chrome} if options.chrome else {"channel": "chrome"}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--no-sandbox"], **launch)

        def window(sample=None):
            return Editor(browser, f"http://127.0.0.1:{server.server_port}/", sample)
        readme_pictures(window)
        first_score(window)
        guide_pictures(window)
        browser.close()
    server.shutdown()


if __name__ == "__main__":
    main()
