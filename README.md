<p align="center">
  <img src="web/logo.svg" alt="Mezzoforte logo" width="150">
</p>

<p align="center">G R A F I T E</p>

<h1 align="center">Mezzoforte</h1>

<p align="center">
  <strong>Music notation in your browser</strong>
</p>

<p align="center">
  Write, edit and print scores, from a melody to a full ensemble.<br>
  Nothing to build, no account: your music stays on your computer.
</p>

<p align="center">
  <a href="https://github.com/grafite-audio"><img src="https://img.shields.io/badge/part%20of-GRAFITE%20Audio-e9b361.svg" alt="Part of GRAFITE Audio"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-LGPL--3.0--or--later-blue.svg" alt="License: LGPL-3.0-or-later"></a>
</p>

<p align="center">
  <img src="docs/images/editor.png" alt="A piano piece in the editor, with two notes selected and the palette of signs" width="900">
</p>

---

## Overview

Mezzoforte is the music notation editor of [GRAFITE Audio](https://github.com/grafite-audio). You
write notes with the computer keyboard, the mouse or a MIDI keyboard, and the page is engraved
as you go: spacing, beams, slurs and line breaks take care of themselves.

- **Complete pages.** Two voices on each staff, chords, tuplets, grace notes, slurs, dynamics,
  articulations, ornaments, fingering, lyrics, chord symbols, repeats and endings.
- **Any ensemble.** Add, move and remove instruments at any time, and print their parts.
- **Easy to rework.** Copy, cut and insert whole measures between the others, and find what you can
  do on a right click.
- **Several scores at once.** Each in its tab, with notes and measures to copy from one to the other.
- **MIDI.** Open a MIDI file as a score, with a choice of tracks and hands, or play the notes on
  your keyboard one step at a time.
- **At home with other programs.** Reads and writes MusicXML, and writes PDF, SVG and PNG.
- **On the music stand.** Whole pages in full screen, turned with a key, a click or a pedal.

| Lyrics and chords | MIDI files |
| --- | --- |
| <img src="docs/images/song.png" alt="A song with lyrics and chord symbols while a note is being written" width="440"> | <img src="docs/images/midi.png" alt="The window that opens a MIDI file, with tracks, staves and key" width="440"> |

Mezzoforte is in active development. It does not play or record music yet: that will come with
the GRAFITE audio engine. See the [present state](docs/STATUS.md).

## Quick start

You need Python 3.9 or later, Git and a recent browser, on macOS, Linux or Windows. Chrome is the
browser we test with. There is nothing to compile and nothing else to download.

With [pipx](https://pipx.pypa.io), which gives each program a place of its own:

```sh
pipx install git+https://github.com/grafite-audio/grafite-mezzoforte
grafite-mezzoforte
```

Or with pip, in a virtual environment:

```sh
python3 -m venv mezzoforte
mezzoforte/bin/pip install git+https://github.com/grafite-audio/grafite-mezzoforte
mezzoforte/bin/grafite-mezzoforte
```

If the command is not found after pipx, run `pipx ensurepath` and open a new terminal.
On Windows, write `py` for `python3` and `mezzoforte\Scripts` for `mezzoforte/bin`. To update, use
`pipx upgrade grafite-mezzoforte`, or the same pip command with `--upgrade`. From a copy of the
repository, `python3 run.py` starts Mezzoforte without installing it.

The editor opens on <http://127.0.0.1:8770/>, and only this computer can reach it. Choose a template or an example, press **N**
and type the notes with **A** to **G**. **?** opens the help. Ctrl-C in the terminal stops the
program; `--port` changes the port and `--no-open` leaves the browser closed.

The [user guide](docs/guides/user-guide.md) goes through everything else.

## Documentation

| Start here | Content |
| --- | --- |
| [User guide](docs/guides/user-guide.md) | Writing, changing, printing and exchanging scores |
| [Documentation index](docs/INDEX.md) | All documents |
| [Architecture](docs/ARCHITECTURE.md) | How the editor is made, and why |
| [File format](docs/FILE_FORMAT.md) | The `.mezzo` document |
| [Development](docs/DEVELOPMENT.md) | Workflow, rules, tests and layout of the repository |
| [Roadmap](docs/ROADMAP.md) | What is done and what is planned |
| [Status](docs/STATUS.md) | Where the work stands |
| [Changes](CHANGELOG.md) | What is new in each public version |

Mezzoforte is developed under [GRAFITE Audio](https://github.com/grafite-audio), beside the
[GRAFITE](https://github.com/grafite-audio/grafite) audio framework and
[Corda](https://github.com/grafite-audio/grafite-corda), a lab for modelled strings.

## License

Mezzoforte is free software distributed under the **GNU Lesser General Public License,
version 3 or later**, like the GRAFITE core. See the [LICENSE](LICENSE) file.

SPDX-License-Identifier: `LGPL-3.0-or-later`

Music symbols derive from Bravura, © Steinberg Media Technologies GmbH, and text uses a subset
of Libertinus Serif. Both are under the SIL Open Font License 1.1: see
[OFL-Bravura.txt](web/fonts/OFL-Bravura.txt) and [OFL-Libertinus.txt](web/fonts/OFL-Libertinus.txt).

Copyright (c) 2026 GRAFITE contributors.
