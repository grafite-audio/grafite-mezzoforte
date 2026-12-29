#!/usr/bin/env python3
"""Draw the first page of a score twice, with Mezzoforte and with Verovio.

A development tool. It needs Node, Playwright, Chrome and `pip install verovio`.

    python3 tools/compare_verovio.py web/samples/small-waltz.mezzo OUT [--chrome PATH]

It writes OUT/mezzoforte.png and OUT/verovio.png, at the same scale.
"""
import argparse
import json
import subprocess
from pathlib import Path

import verovio
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DRAW = """
const [root, file, out] = process.argv.slice(1);
const {readFileSync, writeFileSync} = await import("node:fs");
const {parseDocument} = await import(root + "/web/model/document.js");
const {layoutDocument} = await import(root + "/web/layout/layout.js");
const {pageToTree, treeToMarkup} = await import(root + "/web/render/svg.js");
const page = layoutDocument(parseDocument(readFileSync(file, "utf8"))).pages[0];
writeFileSync(out, treeToMarkup(pageToTree(page, {purpose: "export"})));
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("score", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--chrome")
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    score, ours, mei = options.score.resolve(), options.out / "mezzoforte.svg", options.out / "score.mei"
    subprocess.run(["node", "--input-type=module", "-e", DRAW, str(ROOT), str(score), str(ours.resolve())], check=True)
    subprocess.run(["node", str(ROOT / "tools/to_mei.mjs"), str(score), str(mei)], check=True)

    # Ten Verovio units to the millimetre; its "unit" is half a staff space.
    document = json.loads(score.read_text("utf-8"))
    page = document["page"]
    toolkit = verovio.toolkit()
    toolkit.setOptions({
        "font": "Bravura", "scale": 100, "unit": document["style"]["staffHeight"] / 8 * 10,
        "pageWidth": page["width"] * 10, "pageHeight": page["height"] * 10,
        "pageMarginLeft": page["margins"]["left"] * 10, "pageMarginRight": page["margins"]["right"] * 10,
        "pageMarginTop": page["margins"]["top"] * 10, "header": "none", "footer": "none"})
    if not toolkit.loadFile(str(mei)):
        raise SystemExit("Verovio cannot read the score")
    theirs = toolkit.renderToSVG(1)

    launch = {"executable_path": options.chrome} if options.chrome else {"channel": "chrome"}
    width, height = round(page["width"] * 10), round(page["height"] * 10)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--no-sandbox"], **launch)
        for name, svg in (("mezzoforte", ours.read_text("utf-8")), ("verovio", theirs)):
            tab = browser.new_page(viewport={"width": width, "height": height})
            size = f"svg {{width: {width}px; height: {height}px}}" if name == "mezzoforte" else ""
            tab.set_content(f"<style>body {{margin: 0; background: #fff}} {size}</style>{svg}")
            tab.screenshot(path=options.out / f"{name}.png")
        browser.close()
    print(f"Compare {options.out / 'mezzoforte.png'} with {options.out / 'verovio.png'}")


if __name__ == "__main__":
    main()
