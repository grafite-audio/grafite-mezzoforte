#!/usr/bin/env python3
"""Drive the editor in a real browser and measure the printed page.

Optional: it needs Playwright, pdfplumber and Chrome.

    python3 tests/browser/check.py [--chrome PATH] [--shots DIR]
"""
import argparse
import io
import json
import re
import struct
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

import pdfplumber
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from grafite_mezzoforte import server as mezzoforte  # noqa: E402

MM = 25.4 / 72   # millimetres per PDF point
CTRL = "ControlOrMeta"


def near(actual, expected, tolerance, what):
    assert abs(actual - expected) <= tolerance, f"{what}: {actual}, expected {expected}"


def wait_for(page, expression):
    """Poll from outside: the security policy blocks Playwright's own polling."""
    for _ in range(100):
        if page.evaluate(expression):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f"never true: {expression}")


def run_command(page, name):
    """Commands are in menus: call them without opening the menu each time."""
    page.dispatch_event(f"[data-command={name}]", "click")


def new_score(page, template="paper"):
    if not page.evaluate("document.querySelector('#start-dialog').open"):
        run_command(page, "new")
    page.click(f"[data-template={template}]")
    page.click("#start-create")
    page.wait_for_timeout(100)     # the window closes first, then the score opens


def open_sample(page, name):
    if not page.evaluate("document.querySelector('#start-dialog').open"):
        run_command(page, "new")
    page.select_option("#start-sample", name)


def choose(page, name):
    """Open a palette on the left or a tab on the right."""
    button = page.locator(f"[data-choice={name}]")
    if button.get_attribute("aria-selected") != "true":
        button.click()


def add_text(page, label):
    choose(page, "text")
    page.locator("#palette button", has_text=re.compile(f"^{label}$")).click()


def check_notes(page, url, shot):
    """Phase 2: write a melody with the keyboard, then change it."""
    problems = []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(url)
    page.wait_for_selector(".page svg")
    new_score(page)

    def saved():
        page.wait_for_timeout(250)      # Chrome drops downloads that come too fast
        with page.expect_download() as info:
            run_command(page, "save")
        return json.loads(Path(info.value.path()).read_text("utf-8"))

    def melody(score, staff="s1", voice=1):
        voices = {v["measure"]: v for v in score["voices"] if v["staff"] == staff and v["voice"] == voice}
        def name(e):
            pitch = "+".join(n["step"] + {1: "#", -1: "b", 0: ""}[n["alter"]] + str(n["octave"]) for n in e.get("notes", [])) or "r"
            return pitch + ("/%d:%d" % tuple(e["dur"]) if "dur" in e else "")
        return [" ".join(name(e) for e in voices[m["id"]]["events"]) if m["id"] in voices else "-" for m in score["measures"]]

    def field(label):
        return page.locator("aside label.field", has=page.locator("span", has_text=label)).first.locator("input,select,textarea")

    def middle(selector):
        box = page.locator(selector).first.bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    # 32 measures without touching the mouse.
    page.locator("#pages").focus()
    page.keyboard.press("n")
    assert page.get_attribute("#notes", "aria-pressed") == "true"
    phrase = ["5cdef", "4gfed5c0", "6e5.f4d", "7c"]
    for i in range(8):
        for keys in phrase:
            for key in keys:
                page.keyboard.press(key)
    shot("writing")
    page.keyboard.press("Escape")
    score = saved()
    written = melody(score)
    assert len(written) == 32, len(written)
    assert written[0] == "C5/1:4 D5/1:4 E5/1:4 F5/1:4", written[0]
    assert written[1] == "G5/1:8 F5/1:8 E5/1:8 D5/1:8 C5/1:4 r/1:4", written[1]
    assert written[2] == "E5/1:2 F5/3:8 D5/1:8", written[2]
    assert all("r" not in m for i, m in enumerate(written) if i % 4 != 1)
    assert page.inner_text("#notice") == "", page.inner_text("#notice")

    # The last note can be moved, sharpened and taken back while writing.
    new_score(page)
    page.locator("#pages").focus()
    for key in ["n", "5", "g", "ArrowUp", "+", "a", "Shift+ArrowDown", "b", "Backspace", "4", "c", "0"]:
        page.keyboard.press(key)
    assert melody(saved())[0] == "A#4/1:4 A#3/1:4 C4/1:8 r/1:8 r/1:4", melody(saved())[0]
    page.keyboard.press("n")

    # Undo goes back to empty manuscript paper.
    while page.is_enabled("#undo"):
        page.click("#undo")
    assert saved()["measures"] == []

    # Mouse: a click writes at the height of the pointer.
    page.click("#notes")
    page.keyboard.press("5")
    lines = page.locator('.page [data-id="s1"]').first.bounding_box()
    space = lines["height"] / 4
    page.mouse.move(lines["x"] + 85, lines["y"] + 3 * space)
    assert page.locator(".ghost").count() == 1
    shot("ghost")
    page.mouse.click(lines["x"] + 85, lines["y"] + 3 * space)
    assert melody(saved())[0] == "G4/1:4 r/1:4 r/1:2", melody(saved())[0]
    page.keyboard.press("Escape")

    # Dragging a note changes its pitch; keys change the selected note.
    note = page.locator('.page [data-id="e1"]')
    x, y = middle('[data-id="n1"]')
    page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x, y - 2 * space, steps=5); page.mouse.up()
    assert melody(saved())[0].startswith("D5/1:4"), melody(saved())[0]
    assert note.count() == 1 and page.inner_text("#selection").startswith("D5 · quarter")
    for key in ["ArrowDown", "-", "6"]:
        page.keyboard.press(key)
    assert melody(saved())[0] == "Cb5/1:2 r/1:2", melody(saved())[0]
    choose(page, "notes")
    page.locator("aside button", has_text="♮").click()
    page.keyboard.press(".")
    assert melody(saved())[0] == "C5/3:4 r/1:4", melody(saved())[0]
    page.locator("#pages").focus()

    # Measures: time, key, clef, insertion and removal.
    open_sample(page, "ode-to-joy")
    wait_for(page, "!!document.querySelector('.page [data-id=e40]')")
    shot("ode")
    original = melody(saved())
    slot = page.locator('.page [data-id="s1"]').first.bounding_box()
    page.mouse.click(slot["x"] + slot["width"] - 30, slot["y"] + 3)
    page.mouse.click(slot["x"] + slot["width"] - 30, slot["y"] - 14)
    assert page.inner_text("#selection").startswith("Measure"), page.inner_text("#selection")
    field("Key signature").select_option("-3")
    assert melody(saved()) == original
    field("Time signature").select_option("3/4")
    # The music flows into more, shorter measures.
    assert len(saved()["measures"]) > 18 and page.locator(".overlay .issue").count() == 0
    shot("rebarred")
    page.click("#undo"); page.click("#undo")
    page.locator("aside button", has_text="Empty before").click()
    assert len(melody(saved())) == 17
    page.locator("aside button", has_text="Delete").click()
    assert len(melody(saved())) == 16
    page.click("#undo"); page.click("#undo")
    assert melody(saved()) == original
    # All notes up an octave, in one step.
    page.locator("#pages").focus()
    page.keyboard.press(f"{CTRL}+a")
    assert "notes selected" in page.inner_text("#selection")
    page.keyboard.press("Shift+ArrowUp")
    assert melody(saved())[0].startswith("F#5/1:4")
    page.click("#undo")
    assert melody(saved()) == original

    # Two staves: writing in the lower one lines up with the upper one.
    new_score(page)
    choose(page, "score")
    field("Ensemble").select_option("piano")
    page.locator("#pages").focus()
    for key in ["n", "5", "c", "d", "e", "f", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "Alt+ArrowDown", "6", "c", "g"]:
        page.keyboard.press(key)
    score = saved()
    assert melody(score, "s2")[0] == "C3/1:2 G2/1:2" or melody(score, "s2")[0] == "C3/1:2 G3/1:2", melody(score, "s2")
    shot("piano-notes")
    page.keyboard.press("Escape")

    # The page tab stays within reach while writing, and writing goes on.
    new_score(page)
    page.locator("#pages").focus()
    page.keyboard.press("n")
    choose(page, "score")
    field("Staff height").fill("8"); page.keyboard.press("Tab")
    shot("page-while-writing")
    assert page.get_attribute("#notes", "aria-pressed") == "true"
    choose(page, "selection")
    assert "Writing voice 1" in page.inner_text("#properties")
    assert page.locator("#palette .durations").count() == 1
    page.locator("#pages").focus()

    # Chords, triplets and a note over the barline.
    for key in ["6", "c", "Shift+E", "Shift+G", "u", "4", "g", "a", "b", "5", "c", "4", "0", "u", "6", "d", "7", "e", "5", "f", "t"]:
        page.keyboard.press(key)
    shot("chords")
    score = saved()
    assert score["style"]["staffHeight"] == 8
    assert melody(score)[0] == "C5+E5+G5/1:2 G5/1:8 A5/1:8 B5/1:8 C6/1:4 r/1:8", melody(score)[0]
    assert melody(score)[1:3] == ["D6/1:2 E6/1:2", "E6/1:2 F6/1:4 F6/1:4"], melody(score)
    assert [s["type"] for s in score["spans"]] == ["tie", "tie"]
    page.keyboard.press("Escape")

    # One note of a chord: select, move, delete.
    x, y = middle('[data-id="n2"]')
    page.mouse.click(x, y)
    assert page.inner_text("#selection").startswith("E5 ·"), page.inner_text("#selection")
    before = page.locator('[data-id="n2"]').get_attribute("transform")
    page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x, y + 5, steps=3)
    assert before in page.locator('[data-id="n2"]').get_attribute("transform")
    page.keyboard.press("Escape"); page.mouse.up()
    assert page.locator('[data-id="n2"]').get_attribute("transform") == before
    page.keyboard.press("ArrowDown")
    assert melody(saved())[0].startswith("C5+D5+G5/"), melody(saved())[0]
    page.keyboard.press("Delete")
    assert melody(saved())[0].startswith("C5+G5/"), melody(saved())[0]
    # Moving one tied note moves the other.
    tied = [v for v in saved()["voices"] if v["measure"] == "m2"][0]["events"][1]["id"]
    page.mouse.click(*middle(f'[data-id="{tied}"] path'))
    page.keyboard.press("ArrowUp")
    assert melody(saved())[1:3] == ["D6/1:2 F6/1:2", "F6/1:2 F6/1:4 F6/1:4"], melody(saved())
    page.keyboard.press("t")
    assert len(saved()["spans"]) == 1

    # A second voice, written with the keyboard and with the mouse.
    new_score(page)
    page.locator("#pages").focus()
    for key in ["n", "5", "e", "f", "g", "a", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "v", "ArrowRight", "5", "c"]:
        page.keyboard.press(key)
    assert "voice 2" in page.inner_text("#selection")
    score = saved()
    assert melody(score)[0] == "E5/1:4 F5/1:4 G5/1:4 A5/1:4", melody(score)[0]
    assert melody(score, voice=2)[0] == "r/1:4 C4/1:4 r/1:2", melody(score, voice=2)[0]
    third = score["voices"][0]["events"][2]["id"]
    x, _ = middle(f'[data-id="{third}"] path')
    lines = page.locator('.page [data-id="s1"]').first.bounding_box()
    page.mouse.click(x, lines["y"] + lines["height"])       # the bottom line, on beat 3
    assert melody(saved(), voice=2)[0] == "r/1:4 C4/1:4 E4/1:4 r/1:4", melody(saved(), voice=2)[0]
    assert melody(saved())[0] == melody(score)[0]
    page.keyboard.press("Escape")
    open_sample(page, "small-study")
    wait_for(page, "document.querySelector('#file-name').textContent.startsWith('Small Study')")
    page.wait_for_timeout(200)
    shot("study")
    new_score(page)
    choose(page, "score")
    field("Ensemble").select_option("quartet")
    shot("quartet")
    assert not problems, problems


def check_window(page, url, shot):
    """The window itself: new scores, menus, modes, palettes, tabs and help."""
    problems = []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(url)
    page.wait_for_selector("#start-dialog[open]")
    press = page.keyboard.press
    pressed = lambda name: page.get_attribute(name, "aria-pressed") == "true"
    chosen = lambda name: page.get_attribute(f"[data-choice={name}]", "aria-selected") == "true"
    focus = lambda: page.evaluate("document.activeElement.id")

    # A quartet in three flats, from the keyboard.
    page.fill("#start-title-text", "Quartetto")
    page.click("[data-template=quartet]")
    page.select_option("#start-key", "-3")
    page.focus("#start-measures")
    press("Enter")
    page.wait_for_timeout(100)
    assert page.locator('[data-layer="staves"] [data-id="s4"]').count() >= 1
    assert "Quartetto" in page.inner_text("#file-name") and "not saved" not in page.inner_text("#file-name")
    page.click(".menu >> text=File")
    page.click("text=New…")
    press("Escape")
    assert "Quartetto" in page.inner_text("#file-name")      # Cancel keeps the score

    # Menus work with the keyboard and close by themselves.
    page.locator(".menu > button").first.focus()
    press("ArrowDown")
    assert page.evaluate("document.activeElement.dataset.command") == "new"
    press("ArrowUp")
    assert page.evaluate("document.activeElement.dataset.command") == "print"
    press("Escape")
    assert page.locator(".items:visible").count() == 0
    page.click(".menu >> text=View")
    shot("menu")
    page.mouse.click(900, 700)
    assert page.locator(".items:visible").count() == 0

    # Two modes, always in sight. A duration starts writing.
    press("Escape")
    assert pressed("#select") and not pressed("#notes")
    choose(page, "signs")
    choose(page, "layers")
    page.click("#notes")
    assert pressed("#notes") and chosen("notes") and focus() == "pages"
    page.click("#select")
    assert pressed("#select") and focus() == "pages"
    page.keyboard.press("Escape")
    assert "Nothing selected" in page.inner_text("#selection")
    page.click('#palette button[title^="Half"]')
    assert pressed("#notes") and focus() == "pages"
    press("c")
    assert "half" in page.inner_text("#selection"), page.inner_text("#selection")

    # The keys go on after a click in a palette, and arrows do not turn its pages.
    page.click("[data-choice=signs]")
    page.click('#palette button[title^="Accent"]')
    press("ArrowUp")
    assert chosen("signs") and focus() == "pages"
    press("Escape")

    # Clicks open what they are about.
    name = page.evaluate("document.querySelector('.page [data-id^=e][data-id]').dataset.id")
    box = page.locator(f'[data-id="{name}"] path').first.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    assert chosen("selection") and "selected note" in page.inner_text("#properties").lower(), page.inner_text("#properties")
    slot = page.locator('.page [data-id="s1"]').first.bounding_box()
    page.mouse.click(slot["x"] + slot["width"] - 60, slot["y"] - 12)
    assert chosen("measures") and "chosen measures" in page.inner_text("#properties").lower(), page.inner_text("#properties")

    # The open palette closes at a click; the browser remembers it.
    page.click("[data-choice=measures]")
    assert not page.is_visible("#palette")
    page.wait_for_timeout(600)
    page.reload()                       # work that was not saved comes back at once
    wait_for(page, "document.querySelector('#notice').textContent.includes('Restored')")
    assert not page.is_visible("#start-dialog")
    assert not page.is_visible("#palette")
    page.click("[data-choice=notes]")
    assert page.is_visible("#palette")

    # Instruments come and go in a score with notes.
    new_score(page, "quartet")
    page.locator("#pages").focus()
    for key in "n5cdef":
        press(key)
    press("Escape")
    choose(page, "score")
    names = lambda: page.locator('.instruments [aria-label^="Name"]').evaluate_all("all => all.map(input => input.value)")
    page.select_option("#add-instrument", label="Flute")
    page.select_option("#add-instrument", label="Piano")
    assert names() == ["Flute", "Violin I", "Violin II", "Viola", "Cello", "Piano"], names()
    page.wait_for_timeout(100)
    shot("instruments")
    page.locator('.instruments [title="Move down: Flute"]').focus()
    press("Enter"); press("Enter")
    assert names()[:3] == ["Violin I", "Violin II", "Flute"] and page.evaluate("document.activeElement.title") == "Move down: Flute", names()
    page.click('.instruments [title="Remove: Violin I"]')
    assert "Undo brings it back" in page.inner_text("#notice") and names()[0] == "Violin II"
    assert page.locator('.page [data-id="n1"]').count() == 0
    page.click("#undo")
    assert page.locator('.page [data-id="n1"]').count() == 1

    # Pages one under the other, side by side, two at a time.
    new_score(page)
    choose(page, "page")
    page.locator("aside label.field", has_text="Blank pages").locator("input").fill("5")
    press("Tab")
    boxes = lambda: [page.locator(".page").nth(i).bounding_box() for i in range(5)]
    run_command(page, "zoom-page")
    area = page.locator("#pages").bounding_box()
    assert all(b["height"] < area["height"] and b["width"] < area["width"] for b in boxes())
    first, second, *_ = boxes()
    assert second["y"] > first["y"] + first["height"] and second["x"] == first["x"]
    run_command(page, "arrange-row")
    first, second, *_ = boxes()
    assert second["x"] > first["x"] + first["width"] and second["y"] == first["y"]
    page.locator("#pages").focus()
    press("PageDown"); press("PageDown")
    third = boxes()[2]
    near(third["x"] + third["width"] / 2, area["x"] + area["width"] / 2, 2, "page 3 in the middle")
    page.mouse.move(area["x"] + 300, area["y"] + 300)
    page.mouse.wheel(0, 200)
    page.wait_for_timeout(150)
    assert boxes()[2]["x"] < third["x"] - 100
    run_command(page, "arrange-pairs")
    first, second, third, *_ = boxes()
    assert second["y"] == first["y"] and third["y"] > first["y"] and third["x"] == first["x"]
    shot("pairs")
    # A click still finds the page under it, in the second column too.
    add_text(page, "Free text")
    page.locator("#pages").evaluate("e => e.scrollTo(0, 0)")
    second = boxes()[1]
    page.mouse.click(second["x"] + 60, second["y"] + 90)
    page.keyboard.type("Due")
    press(f"{CTRL}+Enter")
    text = page.locator('.page [data-id="t1"]').bounding_box()
    near(text["x"], second["x"] + 60, 6, "text on page 2")

    # Full screen for playing: two pages, turned by keys and clicks.
    run_command(page, "perform")
    page.wait_for_timeout(400)
    count = lambda: page.inner_text("#perform span")
    assert page.evaluate("Boolean(document.fullscreenElement)") and count() == "1–2 / 5", count()
    shot("perform")
    press("PageDown")
    assert count() == "3–4 / 5", count()
    page.mouse.click(1000, 500)
    assert count() == "5 / 5", count()
    press("ArrowRight")
    page.mouse.click(100, 500)
    assert count() == "3–4 / 5", count()
    press("n")                          # the keys of the editor sleep
    press("Escape")
    page.wait_for_timeout(300)
    assert not page.is_visible("#perform") and not pressed("#notes") and focus() == "pages"
    assert not page.evaluate("Boolean(document.fullscreenElement)")
    run_command(page, "arrange-column")
    run_command(page, "zoom-fit")
    page.select_option("#zoom", "1")

    # Help: search, and writing with the window open.
    new_score(page, "single")
    page.locator("#pages").focus()
    press("?")
    page.keyboard.type("triplets")
    assert page.locator("#help dl > div:visible").count() == 1
    shot("help")
    page.locator("#pages").focus()
    for key in "n5cde":
        press(key)
    shot("help-while-writing")
    assert page.is_visible("#help") and page.locator('.page [data-id^="n"]').count() == 3, page.inner_text("#selection")
    page.focus("#help input")
    press("Escape")
    assert not page.is_visible("#help") and pressed("#notes")
    assert not problems, problems


def check_signs(page, url, shot):
    """Phase 3: slurs, hairpins, lyrics, chord symbols and names, by keyboard and mouse."""
    problems = []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(url)
    page.wait_for_selector(".page svg")
    new_score(page)
    press = page.keyboard.press

    def saved():
        page.wait_for_timeout(250)
        with page.expect_download() as info:
            run_command(page, "save")
        return json.loads(Path(info.value.path()).read_text("utf-8"))

    def events(score):
        return [e for v in score["voices"] for e in v["events"]]

    def field(label):
        return page.locator("aside label.field", has=page.locator("span", has_text=label)).first.locator("input,select,textarea")

    def middle(selector):
        box = page.locator(selector).first.bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def click_note(score, number, **options):
        name = events(score)[number]["id"]
        x, y = middle(f'[data-id="{name}"] path')
        for key in options.get("modifiers", []):
            page.keyboard.down(key)
        page.mouse.click(x, y)
        for key in options.get("modifiers", []):
            page.keyboard.up(key)

    # Two measures, with a slur opened and closed while writing.
    new_score(page)
    page.locator("#pages").focus()
    for key in "n5c":
        press(key)
    press("s")
    assert "slur open" in page.inner_text("#selection")
    for key in "defgabc":
        press(key)
        if key == "f":
            press("Shift+S")
            press("s")
    press("Escape")
    score = saved()
    notes = [e["id"] for e in events(score)]
    assert [(x["type"], x["from"], x["to"]) for x in score["spans"]] == [("slur", notes[0], notes[3])], score["spans"]
    assert events(score)[3]["articulations"] == ["staccato"]

    # Hairpin and dynamics on a selection.
    click_note(score, 4)
    click_note(score, 7, modifiers=["Shift"])
    press("<")
    choose(page, "signs")
    page.click('aside button[title="Dynamic mf"]')
    score = saved()
    assert [x["type"] for x in score["spans"]] == ["slur"]
    assert [(x["type"], x["measure"], x["onset"]) for x in score["marks"]] == [("crescendo", "m2", [0, 1]), ("dynamic", "m2", [0, 1])], score["marks"]
    assert score["marks"][0]["until"] == {"measure": "m2", "onset": [1, 1]}, score["marks"]

    # A grace note, its pitch, and a trill; undone, so that the rest is as before.
    click_note(score, 1)
    for key in ("/", "ArrowUp", "ArrowRight", "Shift+T"):
        press(key)
    shot("ornaments")
    note = events(saved())[1]
    assert len(note["grace"]) == 1 and note["grace"][0]["slash"] and note["articulations"] == ["trill"], note
    for _ in range(3):
        press("Control+z")
    assert events(saved()) == events(score)

    # Lyrics go from note to note; Backspace goes back.
    click_note(score, 0)
    press("l")
    page.keyboard.type("Twin-kle ")
    page.keyboard.type("lit")
    shot("lyrics")
    page.keyboard.type("-tle star_")
    press("Backspace")
    assert page.locator(".sign-editor").input_value() == "star"
    press("ArrowDown")
    page.keyboard.type("two")
    press("Escape")
    words = [e.get("lyrics") for e in events(saved())]
    assert words[:4] == [[{"verse": 1, "text": "Twin", "hyphen": True}], [{"verse": 1, "text": "kle"}],
                         [{"verse": 1, "text": "lit", "hyphen": True}], [{"verse": 1, "text": "tle"}]], words
    assert words[4] == [{"verse": 1, "text": "star", "extend": True}, {"verse": 2, "text": "two"}], words[4]
    assert words[5] is None

    # Chord symbols, words and fingering.
    click_note(score, 0)
    press("h")
    page.keyboard.type("Bbm7  F#7")
    press("Enter")
    chords = [(m["onset"], m["text"]) for m in saved()["marks"] if m["type"] == "chord"]
    assert chords == [([0, 1], "Bbm7"), ([1, 2], "F#7")], chords
    click_note(score, 5)
    choose(page, "text")
    page.click('aside button:has-text("Words")')
    page.keyboard.type("dolce e legato")
    press("Enter")
    click_note(score, 0)
    choose(page, "signs")
    field("Lowest note first").fill("2")
    field("Lowest note first").press("Tab")
    choose(page, "text")
    field("Tempo words").fill("Andante")
    field("Tempo words").press("Tab")
    field("Beats per minute").fill("72")
    field("Beats per minute").press("Tab")
    score = saved()
    assert events(score)[0]["notes"][0]["fingering"] == "2"
    assert [m for m in score["marks"] if m["type"] == "tempo"][0]["bpm"] == 72
    assert [m for m in score["marks"] if m["type"] == "direction"][0]["text"] == "dolce e legato"

    # Signs are selected, dragged, moved with the arrows and put back.
    x, y = middle('[data-id="k2"]')
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x, y + 30, steps=5)
    page.mouse.up()
    mark = saved()["marks"][1]
    near(mark["offset"]["dy"], 30 / (96 / 25.4) / (score["style"]["staffHeight"] / 4), 0.05, "drag of a sign")
    assert "Dynamic: mf" in page.inner_text("#selection")
    press("ArrowUp")
    press("ArrowUp")
    near(saved()["marks"][1]["offset"]["dy"], mark["offset"]["dy"] - 0.5, 1e-6, "arrows on a sign")
    page.click('aside button:has-text("Reset position")')
    assert "offset" not in saved()["marks"][1]
    page.mouse.dblclick(*middle('[data-id="k2"]'))
    page.keyboard.type("p")
    press("Enter")
    assert saved()["marks"][1]["text"] == "p"
    shot("signs")
    press("Delete")
    assert "k2" not in [m["id"] for m in saved()["marks"]]
    press(f"{CTRL}+z")

    # Writing stays quick in a long score: the panels must not work it all out again.
    long = json.loads(json.dumps(score))
    template = [v for v in long["voices"] if v["measure"] == "m2"][0]
    long["measures"] = long["measures"][:1] + [{"id": f"q{i}"} for i in range(300)]
    long.update(marks=[], spans=[], voices=[{**template, "id": f"qv{i}", "measure": f"q{i}", "events": [
        {"id": f"qe{i}x{k}", "dur": [1, 4], "notes": [{"id": f"qn{i}x{k}", "step": "C", "alter": 0, "octave": 5}]} for k in range(4)]} for i in range(300)])
    other = page.context.new_page()
    other.on("dialog", lambda dialog: dialog.accept())
    other.goto(url)
    other.wait_for_selector("#start-dialog[open]")
    other.click("#start-cancel")
    other.set_input_files("#file", {"name": "long.mezzo", "mimeType": "application/json", "buffer": json.dumps(long).encode()})
    other.wait_for_selector('[data-id="qe5x0"]')
    times = other.evaluate("""() => ["n", "c", "d", "e", "f", "g"].map(key => {
      const start = performance.now();
      document.querySelector("#pages").dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true}));
      document.body.getBoundingClientRect();
      return Math.round(performance.now() - start);
    })""")
    print(f"a key in 301 measures: {times[1:]} ms")
    assert sorted(times[1:])[2] < 250, times
    other.close()

    # A pasted text fills one note for each syllable.
    click_note(score, 0)
    press("l")
    page.evaluate("""() => {
      const data = new DataTransfer();
      data.setData("text", "One two-three four");
      document.querySelector(".sign-editor").dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true, bubbles: true}));
    }""")
    words = [e["lyrics"][0]["text"] for e in events(saved())[:4]]
    assert words == ["One", "two", "three", "four"], words
    press(f"{CTRL}+z")
    assert events(saved())[0]["lyrics"][0]["text"] == "Twin"

    # Names beside the staves.
    choose(page, "score")
    name = page.locator('.instruments [aria-label^="Name"]').first
    name.fill("Voice")
    name.press("Tab")
    field("Names beside").select_option("first")
    wait_for(page, "[...document.querySelectorAll('.page text')].some(text => text.textContent === 'Voice')")
    for sample in ["small-waltz", "twinkle"]:
        open_sample(page, sample)
        page.wait_for_timeout(400)
        shot(sample)
    assert not problems, problems


def check_editing(page, url, shot):
    """Phase 4, block 1: clipboard, transposition, voices, staves, ends of slurs."""
    problems = []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(url)
    page.wait_for_selector(".page svg")
    new_score(page)
    press = page.keyboard.press

    def saved():
        page.wait_for_timeout(250)
        with page.expect_download() as info:
            run_command(page, "save")
        return json.loads(Path(info.value.path()).read_text("utf-8"))

    def music(score, staff="s1", voice=1):
        voices = {v["measure"]: v for v in score["voices"] if v["staff"] == staff and v["voice"] == voice}
        names = lambda e: "+".join(n["step"] + {1: "#", -1: "b", 0: ""}[n["alter"]] + str(n["octave"]) for n in e.get("notes", [])) or "r"
        return [" ".join(names(e) for e in voices[m["id"]]["events"]) if m["id"] in voices else "-" for m in score["measures"]]

    def select(name, **options):
        box = page.locator(f'[data-id="{name}"] path').first.bounding_box()
        for key in options.get("modifiers", []):
            page.keyboard.down(key)
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        for key in options.get("modifiers", []):
            page.keyboard.up(key)

    def click_measure(number):
        """Beside the notes, near the end of a measure of the first system."""
        lines = page.locator('.page [data-id="s1"]').first.bounding_box()
        page.mouse.click(lines["x"] + lines["width"] * (number + 0.98) / 4, lines["y"] - 12)

    choose(page, "score")
    page.locator("aside label.field", has=page.locator("span", has_text="Ensemble")).locator("select").select_option("piano")
    page.locator("#pages").focus()
    for key in "n5cdef":
        press(key)
    press("Escape")
    names = [e["id"] for e in saved()["voices"][0]["events"]]
    select(names[0])
    select(names[1], modifiers=["Shift"])
    press("s")
    press(f"{CTRL}+c")
    assert page.inner_text("#notice") == "Copied.", page.inner_text("#notice")

    # Paste at a note, then at the insertion point in another staff.
    select(names[2])
    press(f"{CTRL}+v")
    score = saved()
    assert music(score)[0] == "C5 D5 C5 D5", music(score)
    assert len(score["spans"]) == 2 and "2 notes selected" in page.inner_text("#selection")
    press("n")
    press("Alt+ArrowDown")
    press(f"{CTRL}+v")
    press("g")
    score = saved()
    assert music(score, "s2")[0] == "r C5 D5" and music(score, "s2")[1].startswith("G"), music(score, "s2")
    press("Escape")
    page.click("#undo"); page.click("#undo")

    # Cut and paste through the clipboard, and what is not music.
    select(names[0])
    press(f"{CTRL}+x")
    assert music(saved())[0].startswith("r D5"), music(saved())
    page.click("#undo")
    assert len(saved()["spans"]) == 2
    page.evaluate("""() => {
      const data = new DataTransfer();
      data.setData("text", "hello");
      document.body.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true, bubbles: true}));
    }""")
    assert "no copied notes" in page.inner_text("#notice"), page.inner_text("#notice")

    # To the other voice, to the lower staff and back.
    select(names[0])
    press("v")
    assert music(saved(), voice=2)[0].startswith("C5"), music(saved(), voice=2)
    press("v")
    press("Alt+ArrowDown")
    assert "removed" in page.inner_text("#notice"), page.inner_text("#notice")
    score = saved()
    assert music(score)[0].startswith("r D5") and music(score, "s2")[0].startswith("C5"), music(score, "s2")
    shot("moved")
    press("Alt+ArrowUp")
    assert music(saved())[0] == "C5 D5 C5 D5"
    press("Alt+ArrowUp")
    assert "no staff above" in page.inner_text("#notice")

    # The ends of a slur.
    score = saved()
    slur = score["spans"][0]
    events = [e["id"] for e in score["voices"][0]["events"]]
    box = page.locator(f'[data-id="{slur["id"]}"]').first.bounding_box()
    for part in range(0, 21):
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] * part / 20)
        if page.inner_text("#selection").startswith("Slur"):
            break
    assert page.inner_text("#selection").startswith("Slur"), page.inner_text("#selection")
    press("Alt+Shift+ArrowLeft")
    assert saved()["spans"][0]["from"] == events[1]
    page.click('aside button:has-text("← End")')
    assert saved()["spans"][0]["to"] == events[2]
    shot("slur-ends")

    # Transposition of the piece with its key, and of a selection without.
    press("Escape")
    choose(page, "score")
    page.click('#properties button:has-text("Transpose")')
    assert page.input_value("#transpose-scope") == "piece"
    shot("transpose")
    page.click("#transpose-dialog button[value=transpose]")
    score = saved()
    assert score["measures"][0]["key"] == 2 and music(score)[0] == "D5 E5 D5 E5", music(score)
    select(events[0])
    page.click('#properties button:has-text("Transpose")')
    assert page.input_value("#transpose-scope") == "selection"
    page.select_option("#transpose-interval", label="Minor third")
    page.select_option("#transpose-direction", "down")
    page.click("#transpose-dialog button[value=transpose]")
    score = saved()
    assert score["measures"][0]["key"] == 2 and music(score)[0] == "B4 E5 D5 E5", music(score)
    page.click('#properties button:has-text("Transpose")')
    page.click("#transpose-cancel")
    assert music(saved()) == music(score)

    # A measure chosen by a click is copied whole.
    click_measure(0)
    assert page.inner_text("#selection") == "Measure 1 · all staves", page.inner_text("#selection")
    press(f"{CTRL}+c")
    click_measure(2)
    chosen = page.inner_text("#selection")
    press(f"{CTRL}+v")
    number = int(chosen.split()[1])
    assert number > 1 and music(saved())[number - 1] == "B4 E5 D5 E5", (chosen, music(saved()))
    shot("copied")

    # Several measures: inserted between the others, cut, put back, emptied.
    before, count = saved(), len(saved()["measures"])
    click_measure(0)
    page.keyboard.down("Shift")
    click_measure(1)
    page.keyboard.up("Shift")
    assert page.inner_text("#selection") == "Measures 1 to 2 · all staves", page.inner_text("#selection")
    press(f"{CTRL}+c")
    press("ArrowRight")
    press("Shift+ArrowRight")
    assert page.inner_text("#selection") == "Measures 3 to 4 · all staves", page.inner_text("#selection")
    press(f"{CTRL}+Shift+v")
    page.wait_for_timeout(500)      # once only, event or not
    score = saved()
    assert len(score["measures"]) == count + 2 and "Measures 3 to 4" in page.inner_text("#selection"), page.inner_text("#selection")
    assert music(score) == music(before)[:2] * 2 + music(before)[2:], music(score)
    shot("inserted-measures")
    press(f"{CTRL}+x")
    assert music(saved()) == music(before) and page.inner_text("#selection").startswith("Measure 3")
    page.click('aside button:has-text("Copied after")')
    assert music(saved()) == music(before)[:3] + music(before)[:2] + music(before)[3:], music(saved())
    press(f"{CTRL}+z")
    click_measure(0)
    press("Delete")
    assert music(saved())[0] == music(saved(), "s2")[0] == "-"
    press(f"{CTRL}+z")
    # Only one of the staves.
    field = page.locator("aside label.field", has=page.locator("span", has_text="Staves")).locator("select")
    field.select_option("one")
    page.locator("#pages").focus()
    shot("one-staff")
    press("Delete")
    assert music(saved())[0] == "-" and music(saved(), "s2") == music(before, "s2")
    press(f"{CTRL}+z")
    press(f"{CTRL}+c")
    press(f"{CTRL}+Shift+v")
    assert "Only whole measures" in page.inner_text("#notice"), page.inner_text("#notice")
    field.select_option("all")
    page.locator("#pages").focus()
    click_measure(0)
    press(f"{CTRL}+c")

    # The menu of the right button chooses what is under it, then acts on it.
    menu = page.locator(".context")
    entry = lambda text: menu.locator("button", has_text=re.compile("^" + text)).click()
    before = saved()
    box = page.locator(f'[data-id="{before["voices"][0]["events"][0]["id"]}"] path').first.bounding_box()
    centre = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.click(*centre, button="right")
    assert "quarter" in page.inner_text("#selection") and "Lyrics" in menu.inner_text(), menu.inner_text()
    shot("menu")
    press("Escape")
    assert menu.is_hidden() and page.evaluate("document.activeElement.id") == "pages"
    page.mouse.click(*centre, button="right")
    press("ArrowDown")
    press("Enter")                  # Cut
    assert music(saved())[0].startswith("r "), music(saved())
    press(f"{CTRL}+z")
    page.mouse.click(*centre, button="right")
    entry("Choose measure")
    lines = page.locator('.page [data-id="s1"]').first.bounding_box()
    page.mouse.click(lines["x"] + 25, lines["y"] - 12, button="right")
    entry("Copy")
    assert page.inner_text("#notice") == "Copied 1 measure.", page.inner_text("#notice")
    page.mouse.click(lines["x"] + 25, lines["y"] - 12, button="right")
    entry("Insert copied after")
    page.wait_for_timeout(300)
    assert music(saved()) == music(before)[:1] + music(before), music(saved())
    press(f"{CTRL}+z")
    page.mouse.click(lines["x"] + 25, lines["y"] - 12, button="right")
    entry("Insert an empty measure before")
    assert music(saved()) == ["-"] + music(before)
    press(f"{CTRL}+z")
    # Near the corner it stays in the window; a click elsewhere closes it.
    area = page.locator("#pages").bounding_box()
    page.mouse.click(lines["x"] + 100, area["y"] + area["height"] - 20, button="right")
    box = menu.bounding_box()
    assert box["y"] + box["height"] <= page.viewport_size["height"] and "Add text here" in menu.inner_text()
    entry("Add text here")
    page.keyboard.type("Here")
    press("Escape")
    page.mouse.click(area["x"] + 5, area["y"] + 5)
    assert menu.is_hidden()
    click_measure(0)
    press(f"{CTRL}+c")

    # The clipboard reaches another tab.
    other = page.context.new_page()
    other.on("dialog", lambda d: d.accept())
    other.goto(url)
    other.wait_for_selector(".page svg")
    new_score(other)
    other.locator("#pages").focus()
    other.keyboard.press("n")
    other.keyboard.press(f"{CTRL}+v")
    assert "need 2 staves" in other.inner_text("#notice"), other.inner_text("#notice")
    page.bring_to_front()
    field.select_option("one")
    page.locator("#pages").focus()
    press(f"{CTRL}+c")
    other.bring_to_front()
    other.keyboard.press(f"{CTRL}+v")
    assert other.locator('.page [data-id="e1"]').count() == 1, other.inner_text("#notice")
    other.close()
    assert not problems, problems


def check_form(page, url, shot):
    """Phase 4, block 2: repeats, endings, clefs, breaks and new barlines, from the panel."""
    problems = []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(url)
    page.wait_for_selector(".page svg")
    new_score(page)
    press = page.keyboard.press

    def saved():
        page.wait_for_timeout(250)
        with page.expect_download() as info:
            run_command(page, "save")
        return json.loads(Path(info.value.path()).read_text("utf-8"))

    def field(label):
        return page.locator("aside label.field", has=page.locator("span", has_text=label)).first.locator("input,select")

    def select(name, shift=False):
        box = page.locator(f'[data-id="{name}"] path').first.bounding_box()
        if shift:
            page.keyboard.down("Shift")
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        if shift:
            page.keyboard.up("Shift")

    page.locator("#pages").focus()
    for key in "n5cdefgfedcdefgfed":
        press(key)
    press("Escape")
    score = saved()
    events = [e["id"] for v in score["voices"] for e in v["events"]]
    measures = [m["id"] for m in score["measures"]]
    assert len(events) == 16 and len(measures) == 4

    select(events[4])
    choose(page, "measures")
    field("Repeat starts here").check()
    # An ending over the measures of all the selected notes.
    select(events[8])
    select(events[12], shift=True)
    field("Ending").fill("1, 2")
    field("Ending").press("Tab")
    select(events[12])
    field("Repeat ends").select_option("3")
    select(events[6])
    field("Clef from here").select_option("F4")
    select(events[7])
    field("After this measure").select_option("system")
    score = saved()
    assert score["version"] == 3
    assert score["measures"][1] == {"id": measures[1], "repeatStart": True, "break": "system"}, score["measures"]
    assert [m.get("ending") for m in score["measures"]] == [None, None, [1, 2], [1, 2]]
    assert score["measures"][3]["repeatEnd"] == 3
    assert [(c["measure"], c["onset"], c["clef"]) for c in score["clefs"]] == [(measures[1], [1, 2], "F4")], score["clefs"]
    assert page.locator(".overlay .break").count() == 1
    shot("form")
    # A click after the clef change writes in the new clef.
    field("Ending").fill("one")
    field("Ending").press("Tab")
    assert "numbers of an ending" in page.inner_text("#notice"), page.inner_text("#notice")

    select(events[0])
    field("Time signature").select_option("3/4")
    score = saved()
    assert len(score["measures"]) == 6 and all(len(v["events"]) == 3 for v in score["voices"][:5]), score["voices"]
    assert "too full" not in page.inner_text("#notice")
    shot("three-four")
    page.click("#undo")
    assert len(saved()["measures"]) == 4

    new_score(page)
    page.locator("#pages").focus()
    for key in "n6cu5def":
        press(key)
    press("Escape")
    score = saved()
    select(score["voices"][0]["events"][0]["id"])
    choose(page, "measures")
    field("Time signature").select_option("3/4")
    assert "stay in their measures" in page.inner_text("#notice"), page.inner_text("#notice")
    assert saved()["measures"][0]["time"] == [3, 4]
    assert not problems, problems


def check_scores(page, url, shot):
    """Several scores open at once, each with its own state."""
    problems, answers = [], []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept() if answers.pop(0) else d.dismiss())
    page.goto(url)
    page.evaluate("localStorage.clear()")
    page.reload()
    page.wait_for_selector("#start-dialog[open]")
    press = page.keyboard.press
    tabs = lambda: page.evaluate("""[...document.querySelectorAll(".score")].map(score => score.querySelector("[role=tab]").textContent +
      (score.classList.contains("modified") ? "*" : "") + (score.querySelector("[aria-selected=true]") ? " <" : ""))""")
    notes = lambda: page.locator('.page [data-id^="n"]').count()
    scroll = lambda: page.evaluate("document.querySelector('#pages').scrollTop")

    # The blank page gives its place to the first score; the others go beside it.
    open_sample(page, "small-waltz")
    page.wait_for_selector('.page [data-id="n1"]')
    assert page.is_hidden("#scores")
    new_score(page)
    assert tabs() == ["Small Waltz", "Untitled <"], tabs()
    page.locator("#pages").focus()
    for key in "n5cde":
        press(key)
    assert tabs()[1] == "Untitled* <"

    # Each one keeps its zoom, place, selection and undo; writing stops.
    page.click(".score:first-child [role=tab]")
    assert page.get_attribute("#notes", "aria-pressed") == "false" and page.is_disabled("#undo")
    page.select_option("#zoom", "2")
    page.evaluate("document.querySelector('#pages').scrollTo(0, 300)")
    box = page.locator('.page [data-id="s1"]').first.bounding_box()
    page.mouse.click(box["x"] + 300, box["y"] - 20)
    chosen, place = page.inner_text("#selection"), scroll()
    assert chosen.startswith("Measure") and place > 200, (chosen, place)
    press("Alt+PageDown")
    assert tabs()[1].endswith("<") and page.input_value("#zoom") == "1" and "Undo" in page.get_attribute("#undo", "title")
    shot("scores")
    press("Alt+PageUp")
    assert (page.inner_text("#selection"), scroll(), page.input_value("#zoom")) == (chosen, place, "2")

    # Measures go from one score to the other. Undo touches only the one in view.
    press(f"{CTRL}+c")
    press("Alt+PageDown")
    page.keyboard.press("Escape")
    box = page.locator('.page [data-id="s1"]').first.bounding_box()
    page.mouse.click(box["x"] + box["width"] - 12, box["y"] - 12)
    press(f"{CTRL}+Shift+v")
    page.wait_for_timeout(400)
    assert "need 2 staves" in page.inner_text("#notice"), page.inner_text("#notice")
    press(f"{CTRL}+z")
    assert tabs() == ["Small Waltz", "Untitled* <"]

    # A copy, the menu of a tab, and a click on the cross, which asks.
    page.click(".score:nth-child(2) [role=tab]", button="right")
    page.click('.context button:has-text("Duplicate")')
    assert tabs() == ["Small Waltz", "Untitled*", "Untitled copy* <"], tabs()
    press(f"{CTRL}+z")
    page.locator("#pages").focus()
    press("t")
    page.mouse.click(700, 500)
    page.keyboard.type("only here")
    page.click(".score:nth-child(2) [role=tab]")        # also ends the text
    assert "only here" not in page.inner_text("#pages")
    page.click(".score:nth-child(3) [role=tab]")
    assert "only here" in page.inner_text("#pages")
    answers.append(False)
    page.click(".score:nth-child(3) .close")
    assert len(tabs()) == 3 and not answers

    # Every score that is not saved comes back, in order.
    page.wait_for_timeout(600)
    page.reload()
    wait_for(page, "document.querySelector('#notice').textContent.includes('Restored')")
    assert tabs() == ["Untitled*", "Untitled copy* <"], tabs()
    page.locator(".score:nth-child(2) [role=tab]").focus()
    press("ArrowLeft")
    assert tabs()[0].endswith("<")
    answers.append(True)
    press("Delete")
    assert page.is_hidden("#scores") and "only here" in page.inner_text("#pages")
    answers.append(True)
    run_command(page, "close")
    assert page.inner_text("#file-name") == "Untitled" and notes() == 0
    page.wait_for_timeout(600)
    assert page.evaluate("Object.keys(localStorage).filter(key => key.includes('recovery')).length") == 0
    # A copy that an older version left.
    page.evaluate("""async () => localStorage.setItem("mezzoforte.recovery", JSON.stringify({savedAt: Date.now(), name: "Old", text: await (await fetch("samples/twinkle.mezzo")).text()}))""")
    page.reload()
    wait_for(page, "document.querySelector('#file-name').textContent === 'Old · not saved'")
    assert not problems, problems


def check_files(browser, url, folder):
    """Phase 4, block 3: saving over the same file, exports, parts and MusicXML."""
    context = browser.new_context(viewport={"width": 1400, "height": 950}, accept_downloads=True)
    # The dialogs of the browser cannot be driven: private files stand in for them.
    context.add_init_script("""
      const folder = () => navigator.storage.getDirectory();
      window.showSaveFilePicker = async ({suggestedName}) => { window.asked = (window.asked ?? 0) + 1; return (await folder()).getFileHandle(window.nextName ?? suggestedName, {create: true}); };
      window.showOpenFilePicker = async () => [await (await folder()).getFileHandle(window.nextName)];
      window.contents = async name => (await (await (await folder()).getFileHandle(name)).getFile()).text();
      window.overwrite = async (name, text) => { const s = await (await (await folder()).getFileHandle(name, {create: true})).createWritable(); await s.write(text); await s.close(); };
    """)
    page = context.new_page()
    problems, dialogs = [], []
    page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    page.goto(url)
    page.wait_for_selector(".page svg")
    new_score(page)
    press = page.keyboard.press

    def shot(name):
        if folder:
            page.screenshot(path=folder / f"{name}.png")

    def on_disk(name):
        return json.loads(page.evaluate(f"contents({json.dumps(name)})"))

    # The first Save asks for a file, the next ones write to it.
    page.locator("#pages").focus()
    for key in "n5cdef":
        press(key)
    press("Escape")
    press(f"{CTRL}+s")
    wait_for(page, "document.querySelector('#file-name').textContent === 'Untitled'")
    assert len(on_disk("Untitled.mezzo")["voices"][0]["events"]) == 4
    page.locator("#pages").focus()
    for key in "ng":
        press(key)
    press("Escape")
    assert "not saved" in page.inner_text("#file-name")
    press(f"{CTRL}+s")
    wait_for(page, "!document.querySelector('#file-name').textContent.includes('not saved')")
    assert page.evaluate("asked") == 1
    page.evaluate("nextName = 'Second.mezzo'")
    run_command(page, "save-as")
    wait_for(page, "document.querySelector('#file-name').textContent === 'Second'")
    assert on_disk("Second.mezzo") == on_disk("Untitled.mezzo") and page.evaluate("asked") == 2
    # A file that something else changed is not replaced without asking.
    page.wait_for_timeout(50)
    page.evaluate("overwrite('Second.mezzo', '{}')")
    press(f"{CTRL}+s")
    wait_for(page, "contents('Second.mezzo').then(text => text.length > 10).catch(() => false)")
    assert any("Another program" in message for message in dialogs), dialogs
    # A file that is open already is shown, not opened twice.
    run_command(page, "open")
    wait_for(page, "document.querySelector('#notice').textContent.includes('open already')")
    assert page.is_hidden("#scores")
    # Open brings its file along.
    page.evaluate("nextName = 'Untitled.mezzo'")
    run_command(page, "open")
    wait_for(page, "document.querySelector('#file-name').textContent === 'Untitled'")
    press(f"{CTRL}+s")
    page.wait_for_timeout(200)
    assert page.evaluate("asked") == 2

    def export(fmt, what="score", count=1):
        run_command(page, "export")
        page.select_option("#export-what", what)
        page.select_option("#export-format", fmt)
        files = []
        keep = lambda item: files.append(item)
        page.on("download", keep)
        page.click("#export-dialog [value=export]")
        for _ in range(100):
            if len(files) == count:
                break
            page.wait_for_timeout(50)
        page.remove_listener("download", keep)
        assert len(files) == count, (fmt, what, len(files), page.inner_text("#notice"))
        return [(item.suggested_filename, Path(item.path()).read_bytes()) for item in files]

    open_sample(page, "print-check")
    wait_for(page, "document.querySelector('.page [data-id=t2]')?.textContent.includes('100 mm')")
    run_command(page, "export")
    shot("export-dialog")
    page.click("#export-cancel")
    [(name, data)] = export("pdf")
    assert name.endswith(".pdf") and data.startswith(b"%PDF")
    with pdfplumber.open(io.BytesIO(data)) as document:
        sheet = document.pages[0]
        near(float(sheet.width) * MM, 210, 0.01, "direct PDF: paper width")
        assert "100 mm" in sheet.extract_text()
        lines = [l for l in sheet.lines if l["x1"] - l["x0"] > 100]
        near((lines[0]["x1"] - lines[0]["x0"]) * MM, 100, 0.001, "direct PDF: 100 mm wide")
        tops = [l["top"] for l in lines]
        near((max(tops) - min(tops)) * MM, 100, 0.001, "direct PDF: 100 mm high")
    [(name, data)] = export("svg")
    assert name.endswith(".svg") and b"data:font/woff2;base64," in data
    drawing = context.new_page()
    drawing.set_content(data.decode("utf-8").split("?>", 1)[1])
    drawing.wait_for_timeout(200)
    assert drawing.evaluate("[...document.fonts].some(font => font.status === 'loaded')")
    drawing.close()

    # MusicXML goes out and comes back; it is then a new, unsaved score.
    open_sample(page, "small-waltz")
    wait_for(page, "document.querySelector('#file-name').textContent === 'Small Waltz'")
    before = page.locator(".page [data-layer=music] > g").count()
    [(name, data)] = export("musicxml")
    assert name == "Small Waltz.musicxml", name
    page.set_input_files("#file", {"name": "Small Waltz.musicxml", "mimeType": "application/xml", "buffer": data})
    wait_for(page, "document.querySelector('#notice').textContent.includes('Imported')")
    assert "not saved" in page.inner_text("#file-name")
    assert page.locator(".page [data-layer=music] > g").count() == before
    shot("imported")

    # Every part of a quartet, one file each.
    new_score(page)
    choose(page, "score")
    page.locator("aside label.field", has=page.locator("span", has_text="Ensemble")).locator("select").select_option("quartet")
    page.locator("#pages").focus()
    for key in "n5cdef":
        press(key)
    press("Escape")
    files = export("mezzo", "parts", 4)
    assert [name for name, _ in files] == [f"Untitled - {part}.mezzo" for part in ("Violin I", "Violin II", "Viola", "Cello")], files
    assert [len(json.loads(data)["parts"]) for _, data in files] == [1, 1, 1, 1]
    [(name, data)] = export("pdf", "p1")
    assert name == "Untitled - Violin I.pdf"
    with pdfplumber.open(io.BytesIO(data)) as document:
        assert "Violin I" in document.pages[0].extract_text()
    assert not problems, problems
    context.close()


def midi_file():
    """Two hands of a piano in two tracks, as other programs write them."""
    def track(channel, notes):
        data, now = b"", 0
        for time, status, pitch in sorted(event for start, end, pitch in notes for event in ((start, 0x90, pitch), (end, 0x80, pitch))):
            wait, now = time - now, time
            data += bytes([wait >> 7 | 128, wait & 127, status | channel, pitch, 80 if status == 0x90 else 0])
        data += bytes([0, 0xFF, 0x2F, 0])
        return b"MTrk" + struct.pack(">I", len(data)) + data
    right = [(i * 240, i * 240 + 230, pitch) for i, pitch in enumerate((67, 71, 74, 71, 72, 69, 66, 69))]
    left = [(0, 950, 43), (0, 950, 50), (960, 1910, 50)]
    return b"MThd" + struct.pack(">IHHH", 6, 1, 2, 480) + track(0, right) + track(1, left)


KEYBOARD = """
  const input = {name: "Test keys", type: "input", state: "connected", onmidimessage: null};
  const access = {inputs: new Map(), onstatechange: null};
  navigator.requestMIDIAccess = async () => access;
  window.testKeys = {
    plug() { access.inputs.set("1", input); access.onstatechange?.({port: input}); },
    send(...data) { input.onmidimessage?.({data: Uint8Array.from(data)}); },
  };
"""


def check_midi(page, url, shot):
    """MIDI files and notes from a MIDI keyboard, here a simulated one."""
    problems = []
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.add_init_script(KEYBOARD)
    page.goto(url)
    wait_for(page, "document.querySelectorAll('.page').length === 1")
    page.click("#start-cancel")

    def saved():
        page.wait_for_timeout(250)
        with page.expect_download() as info:
            page.keyboard.press("Control+s")
        return json.loads(Path(info.value.path()).read_text())

    def names(score, staff="s1"):
        return [["+".join(n["step"] + {-1: "b", 0: "", 1: "#"}[n["alter"]] + str(n["octave"]) for n in e.get("notes", [])) + "/" + ":".join(map(str, e["dur"]))
                 for e in v["events"]] for v in score["voices"] if v["staff"] == staff]

    def load():
        page.set_input_files("#file", {"name": "two hands.mid", "mimeType": "audio/midi", "buffer": midi_file()})
        wait_for(page, "document.querySelector('#midi-dialog').open")

    load()
    assert page.input_value("#midi-title") == "two hands"
    assert page.locator("#midi-tracks tr").count() == 2
    assert page.locator("#midi-tracks select").nth(1).input_value() == "lower"
    assert "All the notes" in page.inner_text("#midi-fit"), page.inner_text("#midi-fit")
    page.locator("#midi-tracks [type=checkbox]").nth(1).uncheck()
    page.locator("#midi-tracks [type=checkbox]").nth(0).uncheck()
    assert page.is_disabled("#midi-open"), "without tracks there is nothing to open"
    page.locator("#midi-tracks [type=checkbox]").nth(0).check()
    page.locator("#midi-tracks [type=checkbox]").nth(1).check()
    page.locator("#midi-tracks select").nth(1).select_option("lower")
    page.select_option("#midi-key", "1")
    page.fill("#midi-title", "Two hands")
    shot("midi-window")
    page.click("#midi-open")
    wait_for(page, "document.querySelector('.page')?.textContent.includes('Two hands')")
    shot("midi-opened")
    score = saved()
    assert [len(part["staves"]) for part in score["parts"]] == [2] and score["measures"][0]["key"] == 1
    assert names(score) == [["G4/1:8", "B4/1:8", "D5/1:8", "B4/1:8", "C5/1:8", "A4/1:8", "F#4/1:8", "A4/1:8"]], names(score)
    assert names(score, "s2") == [["G2+D3/1:2", "D3/1:2"]], names(score, "s2")
    load()
    page.click("#midi-cancel")
    page.wait_for_timeout(100)
    assert "Two hands" in page.inner_text(".page")

    # The keyboard comes after the button was pressed.
    new_score(page)
    page.click("#keyboard")
    wait_for(page, "document.querySelector('#notice').textContent.includes('No MIDI keyboard yet')")
    page.evaluate("testKeys.plug()")
    assert "Test keys is ready" in page.inner_text("#notice"), page.inner_text("#notice")
    assert page.get_attribute("#keyboard", "aria-pressed") == "true"

    def play(*pitches):
        for pitch in pitches:
            page.evaluate("p => testKeys.send(0x90, p, 80)", pitch)
        for pitch in pitches:
            page.evaluate("p => testKeys.send(0x80, p, 0)", pitch)
    play(60)
    assert "Choose Write" in page.inner_text("#notice")
    page.keyboard.press("n")
    play(60, 67, 64)
    play(66)
    page.evaluate("testKeys.send(0xB0, 64, 127); testKeys.send(0xB0, 64, 0); testKeys.send(0x99, 36, 90); testKeys.send(0x89, 36, 0)")
    page.keyboard.press("6")
    play(62, 70)
    shot("midi-keyboard")
    score = saved()
    assert names(score)[:2] == [["C4+E4+G4/1:4", "F#4/1:4", "/1:4", "D4+Bb4/1:4"], ["D4+Bb4/1:4", "/1:4", "/1:2"]], names(score)
    assert len(score["spans"]) == 2, "both notes of the chord are tied over the barline"
    page.keyboard.press("Control+z")
    assert names(saved())[0] == ["C4+E4+G4/1:4", "F#4/1:4", "/1:4", "/1:4"], "a chord is one step to undo"
    # A key held while others are played, where the score ends: still one chord.
    held = len(saved()["measures"])
    page.keyboard.press("7")
    for _ in range(4):
        play(48)
    ends = len(saved()["measures"])
    page.evaluate("testKeys.send(0x90, 48, 80)")
    for pitch in (60, 61, 64, 67):
        play(pitch)
    page.evaluate("testKeys.send(0x80, 48, 0)")
    score = saved()
    assert ends > held and len(score["measures"]) == ends + 1, (held, ends, len(score["measures"]))
    assert names(score)[-1] == ["C3+C4+Db4+E4+G4/1:1"], names(score)
    for _ in range(5):
        page.keyboard.press("Control+z")
    page.keyboard.press("6")
    assert len(saved()["measures"]) == held
    for _ in range(9):
        page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("q")
    assert names(saved())[0][1] == "Gb4/1:4", "the other name of the key"
    page.click("#keyboard")
    play(60)
    assert names(saved())[0][3] == "/1:4", "the keyboard is off"
    assert not problems, problems


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--chrome")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--url", help="check a copy on another server, such as http://127.0.0.1:8081/")
    options = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", 0), mezzoforte.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = options.url or f"http://127.0.0.1:{server.server_port}/"

    with sync_playwright() as playwright:
        launch = {"executable_path": options.chrome} if options.chrome else {"channel": "chrome"}
        browser = playwright.chromium.launch(args=["--no-sandbox"], **launch)
        context = browser.new_context(viewport={"width": 1400, "height": 950}, accept_downloads=True)
        # Without file access, Save downloads a copy, as in Firefox.
        context.add_init_script("delete window.showSaveFilePicker; delete window.showOpenFilePicker")

        def fresh():
            """A page without the scores that the last check left."""
            cleaner = context.new_page()
            cleaner.goto(url + "logo.svg")
            cleaner.evaluate("localStorage.clear()")
            cleaner.close()
            return context.new_page()

        page = context.new_page()
        problems = []
        page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
        page.on("pageerror", lambda e: problems.append(str(e)))
        dialogs = []
        page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))

        def shot(name):
            if options.shots:
                options.shots.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=options.shots / f"{name}.png")

        def saved():
            with page.expect_download() as info:
                run_command(page, "save")
            return info.value.suggested_filename, json.loads(Path(info.value.path()).read_text("utf-8"))

        def item(score, role):
            return next(i for i in score["freeItems"] if i["role"] == role)

        def centre(selector):
            box = page.locator(selector).first.bounding_box()
            return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

        def drag(start, end, alt=False, steps=6):
            page.mouse.move(*start)
            page.mouse.down()
            if alt:
                page.keyboard.down("Alt")
            page.mouse.move(*end, steps=steps)
            page.mouse.up()
            if alt:
                page.keyboard.up("Alt")

        def field(label):
            return page.locator("aside label.field", has=page.locator("span", has_text=label)).first.locator("input,select,textarea")

        page.goto(url)
        page.wait_for_selector(".page .paper, .page svg")
        assert page.locator('.page:first-child [data-id="s1"]').count() == 0      # a white page
        shot("start")
        new_score(page)
        scale = 96 / 25.4

        # Text presets, edited in place.
        add_text(page, "Title")
        page.keyboard.type("Prima Prova")
        shot("editing")
        page.keyboard.press(f"{CTRL}+Enter")
        add_text(page, "Composer")
        page.keyboard.type("V. Autore")
        page.locator("#page-info").click()          # leaving the field also confirms
        assert page.locator(".text-editor").count() == 0 and page.locator(".page [data-id]").count() > 2
        add_text(page, "Subtitle")
        page.keyboard.press("Escape")               # a cancelled new text leaves nothing
        assert page.locator('[data-id="t3"]').count() == 0

        # Drag, with snapping back to the centre, and without.
        x, y = centre('[data-id="t1"]')
        drag((x, y), (x + 60, y + 30))
        name, score = saved()
        assert name == "Prima Prova.mezzo", name
        near(item(score, "title")["anchor"]["dx"], 60 / scale, 0.02, "drag dx")
        near(item(score, "title")["anchor"]["dy"], 30 / scale, 0.02, "drag dy")
        x, y = centre('[data-id="t1"]')
        page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x - 57, y, steps=5)
        assert page.locator(".guide").count() == 1
        shot("snapping")
        page.mouse.up()
        assert item(saved()[1], "title")["anchor"]["dx"] == 0
        x, y = centre('[data-id="t1"]')
        drag((x, y), (x + 8, y), alt=True)
        dx = item(saved()[1], "title")["anchor"]["dx"]
        near(dx, 8 / scale, 0.02, "drag without snapping")
        # Escape gives up a drag.
        page.mouse.move(*centre('[data-id="t1"]')); page.mouse.down(); page.mouse.move(700, 500, steps=4)
        page.keyboard.press("Escape"); page.mouse.up()
        assert item(saved()[1], "title")["anchor"]["dx"] == dx

        # Arrows merge into one undo step.
        for _ in range(4):
            page.keyboard.press("ArrowRight")
        page.keyboard.press("Shift+ArrowDown")
        near(item(saved()[1], "title")["anchor"]["dx"], dx + 2, 1e-6, "nudge")
        page.keyboard.press("ArrowLeft")
        page.keyboard.press(f"{CTRL}+z")
        page.keyboard.press(f"{CTRL}+z")
        near(item(saved()[1], "title")["anchor"]["dx"], dx, 1e-6, "undo nudges")

        # Properties: focus survives, wrong values are refused.
        page.mouse.click(*centre('[data-id="t1"]'))
        field("Size (pt)").fill("30")
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.type") == "checkbox"
        field("Horizontal").select_option("margin-left")
        field("Size (pt)").fill("9999")
        page.keyboard.press("Tab")
        assert "Not possible" in page.inner_text("#notice")
        assert field("Size (pt)").input_value() == "30"

        # Area selection, several texts, delete, undo.
        paper = page.locator(".page").first.bounding_box()
        drag((paper["x"] + 5, paper["y"] + 5), (paper["x"] + paper["width"] - 5, paper["y"] + 300))
        assert page.inner_text("#selection") == "2 texts selected"
        shot("multiple")
        page.keyboard.press("Delete")
        assert page.locator('.page [data-id^="t"]').count() == 0
        page.click("#undo")
        assert page.locator('.page [data-id^="t"]').count() == 2

        # Free text where the user clicks, then moved to a second page.
        page.locator("#pages").focus()
        page.keyboard.press("Escape")
        choose(page, "page")
        field("Blank pages").fill("2"); page.keyboard.press("Tab")
        page.locator("#pages").focus()
        page.keyboard.press("t")
        page.mouse.click(paper["x"] + 200, paper["y"] + 700)
        page.keyboard.type("Nota")
        page.keyboard.press("Enter")
        page.keyboard.type("a margine")
        page.keyboard.press(f"{CTRL}+Enter")
        page.select_option("#zoom", "0.5")
        first, second = (page.locator(".page").nth(i).bounding_box() for i in (0, 1))
        x, y = centre('[data-id="t3"]')
        drag((x, y), (x + 40, second["y"] + 100), alt=True)
        score = saved()[1]
        moved = item(score, "free")
        assert moved["page"] == 2 and moved["text"] == "Nota\na margine", moved
        near(centre('[data-id="t3"]')[1], second["y"] + 100, 1, "drop on page 2")
        page.click("#undo")
        assert item(saved()[1], "free")["page"] == 1

        # Zoom keeps the point under the pointer, once the page fills the window.
        page.select_option("#zoom", "2")
        page.locator('[data-id="t2"]').scroll_into_view_if_needed()
        page.wait_for_timeout(50)
        x, y = centre('[data-id="t2"]')
        page.mouse.move(x, y)
        page.keyboard.down("Control"); page.mouse.wheel(0, -40); page.keyboard.up("Control")
        page.wait_for_timeout(100)
        nx, ny = centre('[data-id="t2"]')
        assert page.input_value("#zoom") not in ("2", "")
        near(nx, x, 2, "zoom x"); near(ny, y, 2, "zoom y")
        page.select_option("#zoom", "1")

        # Layers: hiding, locking, adding.
        choose(page, "layers")
        page.locator('[data-layer="text"] button', has_text="Show").click()
        assert page.locator('.page [data-id="t1"]').count() == 0
        page.click("#undo")
        page.locator('[data-layer="text"] button', has_text="Lock").click()
        page.keyboard.press("Escape")
        page.locator("#pages").evaluate("e => e.scrollTo(0, 0)")
        page.mouse.click(*centre('[data-id="t1"]'))
        assert page.inner_text("#selection") == "Nothing selected"
        page.click("#undo")
        page.click("text=Add layer")
        page.locator('[data-layer="layer1"] [data-move="-1"]').click()
        assert page.evaluate("document.activeElement.dataset.move") == "-1"
        shot("layers")

        # A4 to Letter keeps a centred title centred.
        page.locator("#pages").focus()
        page.keyboard.press("Escape")
        page.mouse.click(*centre('[data-id="t1"]'))
        field("Horizontal").select_option("center")
        field("Right by").fill("0"); page.keyboard.press("Tab")
        page.locator("#pages").focus(); page.keyboard.press("Escape")
        choose(page, "page")
        field("Size").select_option("Letter")
        paper = page.locator(".page").first.bounding_box()
        near(centre('[data-id="t1"]')[0], paper["x"] + paper["width"] / 2, 1, "centred title")
        field("Orientation").select_option("landscape")
        near(page.locator(".page").first.bounding_box()["width"], 279.4 * scale, 1, "landscape width")
        page.click("#undo"); page.click("#undo")

        # Reopening a saved file gives the same page.
        markup = "[...document.querySelectorAll('.page > svg:first-child')].map(s => s.outerHTML).join('')"
        with page.expect_download() as info:
            run_command(page, "save")
        target = Path(info.value.path()).with_name("Copia.mezzo")
        info.value.save_as(target)
        before = page.evaluate(markup)
        new_score(page)
        assert page.evaluate(markup) != before
        page.set_input_files("#file", target)
        wait_for(page, "document.querySelector('#file-name').textContent === 'Copia'")
        assert page.evaluate(markup) == before
        page.set_input_files("#file", {"name": "bad.mezzo", "mimeType": "application/json", "buffer": b"{"})
        wait_for(page, "document.querySelector('#notice').textContent.includes('Cannot open')")
        assert page.evaluate(markup) == before

        # Changes that were not saved come back; a second tab does not interfere.
        page.mouse.click(*centre('[data-id="t1"]'))
        page.keyboard.press("Shift+ArrowDown")
        changed = page.evaluate(markup)
        other = context.new_page()
        other.goto(url)
        wait_for(other, "document.querySelector('#notice').textContent.includes('another tab')")
        other.close()
        page.reload()
        wait_for(page, "document.querySelector('#notice').textContent.includes('Restored')")
        assert page.evaluate(markup) == changed
        assert "not saved" in page.inner_text("#file-name")

        # PNG size and resolution.
        run_command(page, "export")
        page.select_option("#export-format", "png")
        page.select_option("#export-pages", "current")
        with page.expect_download() as info:
            page.click("#export-dialog [value=export]")
        data = Path(info.value.path()).read_bytes()
        assert struct.unpack(">II", data[16:24]) == (2480, 3508), struct.unpack(">II", data[16:24])
        assert data[37:41] == b"pHYs"
        if options.shots:
            (options.shots / "export.png").write_bytes(data)

        # Printing: page count, paper size and a true 100 mm.
        page.evaluate("dispatchEvent(new Event('beforeprint'))")
        pdf = page.pdf(prefer_css_page_size=True)
        page.evaluate("dispatchEvent(new Event('afterprint'))")
        assert page.locator("#print-area svg").count() == 0
        measured = Path(options.shots or "/tmp") / "check.pdf"
        measured.write_bytes(pdf)
        with pdfplumber.open(measured) as document:
            assert len(document.pages) == 2, f"{len(document.pages)} printed pages"
        open_sample(page, "print-check")
        wait_for(page, "document.querySelector('.page [data-id=t2]')?.textContent.includes('100 mm')")
        # It opens beside the other score, which asks before it closes.
        assert page.locator(".score").count() == 2 and not dialogs
        page.click(".score:first-child [role=tab]")
        run_command(page, "close")
        assert "not saved" in dialogs[0] and page.is_hidden("#scores"), dialogs
        page.evaluate("dispatchEvent(new Event('beforeprint'))")
        measured.write_bytes(page.pdf(prefer_css_page_size=True))
        shot("print-check")
        with pdfplumber.open(measured) as document:
            assert len(document.pages) == 1
            sheet = document.pages[0]
            near(float(sheet.width) * MM, 210, 0.2, "paper width")
            near(float(sheet.height) * MM, 297, 0.2, "paper height")
            lines = [l for l in sheet.lines if l["x1"] - l["x0"] > 100]
            near((lines[0]["x1"] - lines[0]["x0"]) * MM, 100, 0.05, "100 mm wide")
            tops = [l["top"] for l in lines]
            near((max(tops) - min(tops)) * MM, 100, 0.05, "100 mm high")
            print(f"measured {(lines[0]['x1'] - lines[0]['x0']) * MM:.3f} x {(max(tops) - min(tops)) * MM:.3f} mm")
        assert not problems, problems
        page.close()
        page = fresh()
        check_window(page, url, shot)
        page.close()
        page = fresh()
        check_notes(page, url, shot)
        page.close()
        page = fresh()
        check_signs(page, url, shot)
        page.close()
        page = fresh()
        check_editing(page, url, shot)
        page.close()
        page = fresh()
        check_form(page, url, shot)
        page.close()
        page = fresh()
        check_midi(page, url, shot)
        page.close()
        page = fresh()
        check_scores(page, url, shot)
        page.close()
        check_files(browser, url, options.shots)
        browser.close()
    server.shutdown()
    print("browser check passed")


if __name__ == "__main__":
    main()
