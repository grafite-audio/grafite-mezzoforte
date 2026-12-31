# Handover

Where development stopped, and what someone needs to start again without the
conversations that led here. State of 31 December 2026, version 0.15.0. Update this
file at the end of every block of work.

## Where things stand

Phases 0 to 4 are done, and so are blocks 1 to 5 of phase 5. Phase 4 brought the clipboard,
transposition, repeats, clef changes, breaks over the whole piece, MusicXML, PDF and
parts. A review of version 0.9.0 with 654 real scores followed: quick note entry in long
scores, pages that are better filled, hairpins tied to time, grace notes, ornaments,
joined rests. Phase 5 began with the owner's remarks on the window: palettes, tabs, modes,
help, templates, then views, full
screen, instruments that change at any time, then MIDI files and keyboards, and a review of graphic
placement on real pages. Nothing is half finished: the tests pass and the documents match the
code. The owner tried MIDI files and his keyboard, an M-Audio Axiom 49 of the first
generation, and is collecting remarks. What is left is in the
[implementation plan](IMPLEMENTATION-PLAN.md).

Read in this order: this file, the [design](DESIGN.md), the plan, then the
[file format](FILE-FORMAT.md) when the document changes.

## Agreed with the owner

- The editor is a web page. A desktop version with wxWidgets was dropped.
- The interface and all documentation are in English. Conversation is in Italian.
- The reference copy is the git repository `grafite-mezzoforte`, published on
  GitHub under `grafite-audio`. Work goes on `develop`, with one commit for each
  step. `main` moves only after the owner has tried the work and approved it, before he
  uploads. Other branches are only for large changes that rethink the design. The owner pushes.
- The GRAFITE folder on the owner's Mac is a reference for look and conventions,
  read-only.
- MuseScore is the reference for MusicXML.
- Real scores for tests stay on the owner's Mac, in `local/musicxml` and `local/midi`, which git ignores.
  Nothing in `local/` may reach the repository.
- Extracted parts are not linked to the score.
- The licence is the LGPL 2.1, the same as GRAFITE.
- Chrome on macOS is the reference browser. The owner will check Firefox, on
  macOS and Linux, later. Safari is not planned for now.
- MIDI: Mezzoforte reads files, and takes notes from a keyboard one step at a time, with the
  duration chosen on screen, as MuseScore does. Quantisation belongs to GRAFITE: when it
  is ready there, its streams will use the same import.
- When the development is over, there will be a manual for users and a package to install.
- The computer comes first. Tablets, and a program without a browser, may come later.
- In the window, the left inserts and the right changes. See the design.
- Work goes on in blocks. Each ends with tests, updated documents and a short
  report with the known limits and a proposal for the next block. The owner tries
  it and gives the go-ahead.

## Rules the code follows

- Plain ES modules: no libraries, no build step, Python standard library only for
  the server. Development tools may need more.
- `web/model`, `web/layout`, `web/exchange`, `web/render/svg.js`, `pdf.js` and the commands in `web/editor`
  (`commands.js`, `notes.js`, `signs.js`, `clipboard.js`, `measures.js`,
  `move.js`, `transpose.js`, `templates.js`, `instruments.js`,
  `geometry.js`) never touch the browser,
  so Node can test them.
- Every change is a list of operations on an immutable document. A command
  returns operations; `History` applies and validates them.
- Layout works in staff spaces with y pointing down; only the last step uses
  millimetres. Same document, same scene.
- The security policy blocks `style` attributes, inline scripts and `eval`. Setting
  `element.style` from code is allowed.
- Few files, short functions, comments only for reasons.

## Where to change what

| To change | Look in |
| --- | --- |
| What a document may contain | `web/model/document.js`, then `docs/FILE-FORMAT.md` |
| Writing and changing notes | `web/editor/notes.js`; the mode and its keys in `note-input.js` |
| Copying and pasting | `web/editor/clipboard.js`; the browser events in `web/main.js` |
| Signatures, clefs, repeats, breaks, new barlines | `web/editor/measures.js` |
| Notes to another voice or staff | `web/editor/move.js` |
| Transposition | `web/editor/transpose.js` |
| Marks, slurs, lyrics as data | `web/editor/signs.js`; the field over the page in `sign-writer.js` |
| How two voices share a staff | `web/layout/music/cells.js` |
| Distances and rods | `web/layout/music/spacing.js` |
| System breaks | `breakSystems` in `web/layout/music/systems.js` |
| Where signs go | `web/layout/music/marks.js`; articulations and ornaments in `shapes.js` |
| Grace notes | `interpretGraces` in `interpret.js`, `planGraces` in `cells.js`; `addGrace` in `web/editor/notes.js` |
| How a slur finds its shape | `drawSlur` in `web/layout/music/marks.js` |
| Page breaks, distances of systems | `paginate` in `web/layout/layout.js` |
| MusicXML | `web/exchange/`; reading and writing are separate files |
| MIDI files | `midi-file.js` and `midi-read.js` in `web/exchange/`; the window in `web/editor/midi-window.js` |
| MIDI keyboards | `web/editor/midi-keyboard.js`, `enterKeys` in `note-input.js`, the button in `web/main.js` |
| PDF | `web/render/pdf.js` |
| Files, exports | `web/editor/files.js`; parts in `web/editor/parts.js` |
| What can be written, on the left | `web/editor/palettes.js` |
| Tabs on the right | `web/editor/properties.js` |
| Fields and buttons of both | `web/editor/widgets.js` |
| Instruments of a score | `web/editor/instruments.js` |
| New scores | `web/editor/templates.js`; their window in `start.js` |
| Arrangement of the pages, full screen | `web/editor/view.js`, `perform.js` |
| Menus, help window | `web/editor/menus.js`; the help text is in `web/index.html` |
| Keys outside note entry, status line | `web/main.js` |

## Checks before closing a block

```sh
npm test
python3 tests/browser/check.py --chrome PATH --shots DIR
node tools/check_corpus.mjs --write
python3 tools/compare_verovio.py web/samples/small-waltz.mezzo DIR --chrome PATH
```

1. `npm test`: 160 Node tests and 4 Python tests. If an intended change moves
   things, regenerate `tests/golden` and look at the difference. Samples that
   should not change must keep the same reference scene.
2. The browser check drives the real editor in Chrome. Look at the pictures too. It
   also measures how long a key takes in a score of 301 measures.
3. For new signs or spacing, raise the number of rounds of the last test in
   `tests/signs.test.js` from 60 to 1500 for one run: rare collisions show up only
   there. Slurs are outside that test and need the eye.
4. The corpus check reads, lays out and exports the real scores in `local/musicxml` in
   one or two minutes. Most `slur` lines are ends that only brush an accidental. Compare its report with the one of the version before.
5. Compare a page with Verovio. It is a second opinion, not a target.

## Things learned the hard way

- Chrome drops downloads that follow each other too closely: the browser check
  waits 250 ms before each save.
- Playwright's `wait_for_function` is blocked by the security policy, so the
  check polls from outside.
- A property set to `undefined` in a scene breaks the comparison with the
  reference scenes. Leave the property out.
- The bounding box of a slur covers many notes. Clicks and collisions use points
  along the curve.
- `writeEvents` removes the spans of notes that leave a voice. A command that
  moves notes puts them back at the end.
- `dialog[open]` also matches the help, which must not stop the keys: use `dialog:modal`.
- While an element is in full screen, nothing outside it can take the focus.
- The `close` event of a dialog comes a moment after its button was clicked.
- Ids of removed elements are free again. A command that removes something, writes
  music and then puts it back must give it a new id.
- Measure whole commands in the browser, not the layout alone. The panels once worked
  out every place of the score again at each key. What follows from a document is now
  remembered for that document: see `remembered` in `web/model/music.js`.
- A grace note has ids of its own. Code that lists the ids of an event must use
  `namesIn`; `locate` finds the event a grace note belongs to.
- Slur numbers in MusicXML must be free both in time and in the order of the file,
  where one staff follows the other.
- Undo needs no inverse operations: the history keeps the document before and
  after.
- Regenerating the fonts needs files that are not here: Bravura.otf and its
  metadata from the Bravura project, `glyphnames.json` from SMuFL, and the
  Libertinus Serif TTF files. See `tools/extract_fonts.py`.
- To check the exchange again: validate exports with the schema of
  `github.com/w3c/musicxml`, and open the files in
  `src/importexport/musicxml/tests/data` of MuseScore. They are GPL: do not copy
  them into this repository.
- The browser check replaces the file dialogs with private files of the browser.
  The real dialogs need a try by hand.

## Known gaps

- Printing was measured only in Chrome (99.998 mm for 100 mm). Firefox needs a
  run of the **Print check** sample.
- A key takes about 30 ms in a piano piece of three pages and 170 ms in a quartet of
  26 pages, nearly all of it layout. Laying out only the systems that changed is the
  next step if that feels slow.
- The limits of each phase are listed in the implementation plan.
