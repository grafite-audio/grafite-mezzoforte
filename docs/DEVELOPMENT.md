# Development workflow and conventions

How to work on Mezzoforte. For what is done and what comes next, see the
[checkpoint](STATUS.md) and the [roadmap](ROADMAP.md).

## Branch and change policy

- The reference copy is <https://github.com/grafite-audio/grafite-mezzoforte>. Work goes on
  `develop`, with one commit for each step.
- `main` moves only after the owner has tried the work and approved it, before he uploads.
  Other branches are only for large changes that rethink the design. The owner pushes.
- Work goes on in blocks. Each ends with tests, updated documents and a short report with the
  known limits and a proposal for the next block. The owner tries it and gives the go-ahead.

## Part of GRAFITE

Mezzoforte is one of the tools of [GRAFITE Audio](https://github.com/grafite-audio). Users should
feel that they belong together. What they share, and where the model is:

| What | Rule | Model |
| --- | --- | --- |
| Name | The name of the tool is large, GRAFITE small above it. In sentences, "GRAFITE Mezzoforte" once, then "Mezzoforte" | The top bar |
| Logo | A mark of its own, in the family of the tools with a window: dark disk with a thin edge, amber and blue strokes, off-white points. The molecular mark stands for the whole of GRAFITE and is not redrawn | `web/logo.svg`; `corda_lab/web/logo.svg` in grafite-corda; the [asset guide](https://github.com/grafite-audio/.github/tree/main/profile/assets) |
| Colours | The dark palette at the top of `web/mezzoforte.css`, the same as in Corda | `corda_lab/web/app.css` in grafite-corda |
| README | Logo, name, one line, badges; then Overview, Quick start, Documentation as a table, License. Two or three pictures, no manual | The README of [grafite](https://github.com/grafite-audio/grafite) |
| Documents | `AGENTS.md`, and in `docs/` `INDEX`, `ARCHITECTURE`, `DEVELOPMENT`, `ROADMAP`, `STATUS`; guides in `docs/guides/` | grafite, grafite-corda |
| Licence | LGPL-3.0-or-later, with the SPDX line in the README | The LICENSE of grafite |
| Branches | Work on `develop`; `main` only with the owner's approval | All |

When one of these changes in GRAFITE, follow it here. When Mezzoforte needs something new, prefer
a form that the other tools could take too.

## Agreed with the owner

- The editor is a web page. A desktop version with wxWidgets was dropped.
- The interface and all documentation are in English. Conversation is in Italian.
- The GRAFITE folder on the owner's Mac is a reference for look and conventions,
  read-only.
- MuseScore is the reference for MusicXML.
- Real scores for tests stay on the owner's Mac, in `local/musicxml` and `local/midi`, which git ignores.
  Nothing in `local/` may reach the repository.
- Extracted parts are not linked to the score.
- The licence is the LGPL, version 3 or later, for all the GRAFITE tools.
- Chrome on macOS is the reference browser. The owner has tried 0.21.0 in
  Firefox too. Safari is not planned for now.
- MIDI: Mezzoforte reads files, and takes notes from a keyboard one step at a time, with the
  duration chosen on screen, as MuseScore does. Quantisation belongs to GRAFITE: when it
  is ready there, its streams will use the same import.
- When the development is over, there will be a manual for users and an easy way to install,
  the same on macOS, Linux and Windows: pip or pipx, from GitHub. No compiled packages for now.
- The computer comes first. Tablets, and a program without a browser, may come later.
- In the window, the left inserts and the right changes. See the [architecture](ARCHITECTURE.md).

## Rules the code follows

- Plain ES modules: no libraries, no build step, Python standard library only for
  the server. Development tools may need more.
- `web/model`, `web/layout`, `web/exchange`, `web/render/svg.js`, `pdf.js` and the commands in `web/editor`
  (`commands.js`, `notes.js`, `signs.js`, `clipboard.js`, `measure-clipboard.js`, `measures.js`, `context-menu.js`,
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

## Layout of the repository

| Path | Contents |
| --- | --- |
| `run.py` | Starts Mezzoforte from the repository |
| `python/grafite_mezzoforte/` | Local web server, read-only, and the `grafite-mezzoforte` command |
| `pyproject.toml` | The Python package. `web/` enters it as it is |
| `web/model/` | Document, validation, operations, undo |
| `web/layout/` | From document to scene; no browser access |
| `web/layout/music/` | Voices, beams, stems, spacing, systems, signs |
| `web/render/` | From scene to SVG, PNG and PDF |
| `web/exchange/` | MusicXML, read and written; MIDI files, read; no browser access |
| `web/editor/` | Commands, templates, palettes and tabs, files |
| `web/main.js` | Editor state and keyboard |
| `web/logo.svg` | The logo of Mezzoforte, in the family of the GRAFITE tools |
| `web/data/`, `web/fonts/` | Generated font data and font files |
| `web/samples/` | Sample documents |
| `tools/extract_fonts.py` | Regenerates the font data |
| `tools/check_corpus.mjs` | Reads and lays out many scores, and reports problems |
| `tools/build_site.py` | Prepares the folder for a [web server](guides/web-server.md) |
| `tools/screenshots.py` | Makes the pictures in `docs/images` |
| `tools/compare_verovio.py` | Draws a score next to Verovio's version |
| `local/` | Files for local tests, never in the repository |
| `tests/` | Node and Python tests, optional browser check |

## Where to change what

| To change | Look in |
| --- | --- |
| What a document may contain | `web/model/document.js`, then `docs/FILE_FORMAT.md` |
| Writing and changing notes | `web/editor/notes.js`; the mode and its keys in `note-input.js` |
| Copying and pasting | `web/editor/clipboard.js`, whole measures in `measure-clipboard.js`; the browser events in `web/main.js` |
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
| Open scores | `web/main.js`; the row of tabs in `web/editor/score-tabs.js` |
| Files, exports | `web/editor/files.js`; parts in `web/editor/parts.js` |
| What can be written, on the left | `web/editor/palettes.js` |
| Tabs on the right | `web/editor/properties.js` |
| Fields and buttons of both | `web/editor/widgets.js` |
| Instruments of a score | `web/editor/instruments.js` |
| New scores | `web/editor/templates.js`; their window in `start.js` |
| Arrangement of the pages, full screen | `web/editor/view.js`, `perform.js` |
| The menu of the right button | `web/editor/context-menu.js`; shown by `menus.js`, opened by `pointer.js` |
| Menus, help window | `web/editor/menus.js`; the help text is in `web/index.html` |
| Keys outside note entry, status line | `web/main.js` |

## Running the tests

You need Node 20 or later. There is nothing to install.

```sh
npm test
```

The layout tests compare whole pages with reference scenes in `tests/golden`.
After an intended change to the layout, update them and review the diff:

```sh
UPDATE_GOLDEN=1 npm test
```

An optional check drives the editor in Chrome and measures the printed page. It
needs Playwright and pdfplumber for Python:

```sh
python3 tests/browser/check.py
```

To try many real scores at once, put MusicXML files in `local/musicxml`, which git
ignores, and read the report:

```sh
node tools/check_corpus.mjs
```

To check another browser by hand, open the example **Print check**, choose
**Print…** and measure the result: the block of staves must be exactly
100 × 100 mm.

## The Python package

`pip install .` puts `web/` inside the package, without copies in the repository. The version is in
`python/grafite_mezzoforte/__init__.py` and in `package.json`: a test keeps them equal. To try what users get:

```sh
python3 -m venv /tmp/mezzo && /tmp/mezzo/bin/pip install . && /tmp/mezzo/bin/grafite-mezzoforte
```

## A public version

1. Write what changed for users in [CHANGELOG](../CHANGELOG.md), with the known limits.
2. When the owner has approved it, move `main` and put the tag `v` with the version number on it.
3. The owner pushes `main` and the tag, and makes the release on GitHub.
4. The owner updates the web version, which follows `main`: `git pull`, then `tools/build_site.py`. See
   the [guide](guides/web-server.md).

## Checks before closing a block

```sh
npm test
python3 tests/browser/check.py --chrome PATH --shots DIR
node tools/check_corpus.mjs --write
python3 tools/compare_verovio.py web/samples/small-waltz.mezzo DIR --chrome PATH
```

1. `npm test`: 170 Node tests and 8 Python tests. If an intended change moves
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

## Pictures in the documents

`docs/images` holds pictures of the real editor. After a change that shows, make them again:

```sh
python3 tools/screenshots.py --chrome PATH
```

They use the samples of the repository, never scores of others. The same script goes through the
first score of the [user guide](guides/user-guide.md), key by key, and stops if the result is not the
one that the guide promises: change the two together.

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
