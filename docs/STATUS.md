# Development checkpoint

Updated: 2026-12-31. The state of the work, for whoever takes it up next. Update it at the
end of every block. See the [roadmap](ROADMAP.md) for plans and the [index](INDEX.md) for the rest.

| Item | Value |
| --- | --- |
| Repository | grafite-audio/grafite-mezzoforte |
| Version | 0.18.0 on `develop` |
| `main` | 0.17.0, tried and approved by the owner on 2026-12-31 |
| Phases | 0 to 5 done; playing and recording wait for GRAFITE. Phase 6, for everybody, has begun |
| Checks | 160 Node tests, 7 Python tests, the browser check in Chrome on Linux, 654 real scores |
| Tried by the owner | Chrome on macOS; MIDI files; an M-Audio Axiom 49 of the first generation |
| Never tried | Installing on Windows, Firefox, a page-turning pedal, opening our MusicXML in MuseScore itself |
| Next | The owner reads the guide; then the first public release |

## What is there

Phase 4 brought the clipboard, transposition, repeats, clef changes, breaks over the whole
piece, MusicXML, PDF and parts. A review of version 0.9.0 with 654 real scores followed: quick
note entry in long scores, pages that are better filled, hairpins tied to time, grace notes,
ornaments, joined rests. Phase 5 changed the window: palettes, tabs, modes, help, templates,
views, full screen, instruments that change at any time, MIDI files and keyboards, and a review
of graphic placement on real pages. Phase 6 began with the name, the logo and the documents, in the form that the tools of
GRAFITE share, and a Python package that pip and pipx install from GitHub. The user guide has pictures and a first score to write. Nothing is half finished: the tests pass and the documents match the code.

## Open questions for the owner

- **A web version.** The pages are static files, so any web server with HTTPS can offer them, such
  as GitHub Pages or `grafite.org`. The music would still stay on the user's computer. Not decided.

## Known gaps

- Printing was measured only in Chrome (99.998 mm for 100 mm). Firefox needs a run of the
  **Print check** sample.
- A key takes about 50 ms in a piece of 301 measures, nearly all of it layout. Laying out only the
  systems that changed is the next step if that feels slow.
- The limits of each phase are listed in the [roadmap](ROADMAP.md).
