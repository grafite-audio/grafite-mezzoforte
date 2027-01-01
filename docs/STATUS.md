# Development checkpoint

Updated: 2027-01-01. The state of the work, for whoever takes it up next. Update it at the
end of every block. See the [roadmap](ROADMAP.md) for plans and the [index](INDEX.md) for the rest.

| Item | Value |
| --- | --- |
| Repository | grafite-audio/grafite-mezzoforte |
| Version | 0.22.0 |
| `main` | 0.22.0, tried and approved by the owner on 2027-01-01 |
| Web version | <https://grafite-audio.org/mezzoforte/>, from `main`, on the Apache server of the owner |
| Phases | 0 to 5 done; playing and recording wait for GRAFITE. Phase 6, for everybody, has begun |
| Checks | 170 Node tests, 8 Python tests, the browser check in Chrome on Linux, also on Apache 2.4, 654 real scores |
| Tried by the owner | Chrome on macOS, Firefox; MIDI files; an M-Audio Axiom 49 of the first generation |
| Never tried | Installing on Windows, printing in Firefox, a page-turning pedal, opening our MusicXML in MuseScore itself |
| Next | The owner's list of small corrections |

## What is there

Phase 4 brought the clipboard, transposition, repeats, clef changes, breaks over the whole
piece, MusicXML, PDF and parts. A review of version 0.9.0 with 654 real scores followed: quick
note entry in long scores, pages that are better filled, hairpins tied to time, grace notes,
ornaments, joined rests. Phase 5 changed the window: palettes, tabs, modes, help, templates,
views, full screen, instruments that change at any time, MIDI files and keyboards, and a review
of graphic placement on real pages. Phase 6 began with the name, the logo and the documents, in the form that the tools of
GRAFITE share, and a Python package that pip and pipx install from GitHub. The user guide has pictures and a first score to write.
Versions 0.20.0 to 0.22.0 added whole measures that can be cut and inserted, the menu of the right button, and several scores open
in tabs. Nothing is half finished: the tests pass and the documents match the code.

## Known gaps

- Printing was measured only in Chrome (99.998 mm for 100 mm). Firefox needs a run of the
  **Print check** sample.
- A key takes about 50 ms in a piece of 301 measures, nearly all of it layout. Laying out only the
  systems that changed is the next step if that feels slow.
- The limits of each phase are listed in the [roadmap](ROADMAP.md).
