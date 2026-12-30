# Handover

Where development stopped, and what someone needs to start again without the
conversations that led here. State of 30 December 2026, version 0.9.0. Update this
file at the end of every block of work.

## Where things stand

Phases 0 to 4 are done. Phase 4 has three blocks, each on a branch that starts from
the one before. Block 1, `phase-4-editing`: clipboard, transposition, notes moved between voices and staves,
ends of slurs and hairpins. Block 2, `phase-4-form`:
repeats, endings, clef changes, warnings at the end of a system, music that flows
into new measures, breaks over the whole piece. Block 3, `phase-4-exchange`: MusicXML,
PDF, SVG, parts, saving over the opened file. Nothing is half finished: the tests
pass and the documents match the code. Two things can come next: phase 5 of the
[implementation plan](IMPLEMENTATION-PLAN.md), or the review in depth that the owner
wants once the features are in, the placing of all the graphic elements included.

Read in this order: this file, the [design](DESIGN.md), the plan, then the
[file format](FILE-FORMAT.md) when the document changes.

## Agreed with the owner

- The editor is a web page. A desktop version with wxWidgets was dropped.
- The interface and all documentation are in English. Conversation is in Italian.
- The reference copy is the git repository `grafite-mezzoforte`, published on
  GitHub under `grafite-audio`. Each block of work has its own branch, with one
  commit for each step; the owner pushes and merges.
- The GRAFITE folder on the owner's Mac is a reference for look and conventions,
  read-only.
- MuseScore is the reference for MusicXML. The owner will bring real files later.
- Extracted parts are not linked to the score.
- The licence is the LGPL 2.1, the same as GRAFITE.
- Chrome on macOS is the reference browser. The owner will check Firefox, on
  macOS and Linux, later. Safari is not planned for now.
- MIDI and quantisation come last, in phase 5.
- Work goes on in blocks. Each ends with tests, updated documents and a short
  report with the known limits and a proposal for the next block. The owner tries
  it and gives the go-ahead.

## Rules the code follows

- Plain ES modules: no libraries, no build step, Python standard library only for
  the server. Development tools may need more.
- `web/model`, `web/layout`, `web/exchange`, `web/render/svg.js`, `pdf.js` and the commands in `web/editor`
  (`commands.js`, `notes.js`, `signs.js`, `clipboard.js`, `measures.js`,
  `move.js`, `transpose.js`,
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
| Where signs go | `web/layout/music/marks.js` |
| Page breaks | `paginate` in `web/layout/layout.js` |
| MusicXML | `web/exchange/`; reading and writing are separate files |
| PDF | `web/render/pdf.js` |
| Files, exports | `web/editor/files.js`; parts in `web/editor/parts.js` |
| Side panel | `web/editor/panels.js` |
| Keys outside note entry, status line | `web/main.js` |

## Checks before closing a block

```sh
npm test
python3 tests/browser/check.py --chrome PATH --shots DIR
python3 tools/compare_verovio.py web/samples/small-waltz.mezzo DIR --chrome PATH
```

1. `npm test`: 127 Node tests and 4 Python tests. If an intended change moves
   things, regenerate `tests/golden` and look at the difference. Samples that
   should not change must keep the same reference scene.
2. The browser check drives the real editor in Chrome. Look at the pictures too.
3. For new signs or spacing, raise the number of rounds of the last test in
   `tests/signs.test.js` from 60 to 3000 for one run: rare collisions show up only
   there. Slurs are outside that test and need the eye.
4. Compare a page with Verovio. It is a second opinion, not a target.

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
- The top bar is almost full at 1400 pixels. When it wraps, the pages jump.
- Ids of removed elements are free again. A command that removes something, writes
  music and then puts it back must give it a new id.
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
- Layout takes about 50 to 100 ms for 500 measures, up from 40 to 60 before the
  signs. Measure again after phase 4; laying out only the systems that changed is
  the next step if editing feels slow.
- The limits of each phase are listed in the implementation plan.
