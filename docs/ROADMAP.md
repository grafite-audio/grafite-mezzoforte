# Mezzoforte roadmap

Seven phases, each closed by a concrete check. Phase 1 gives the first usable
prototype; from phase 2 the editor writes real music.

| Phase | Result | Status |
| --- | --- | --- |
| 0 Foundations | Document, undo, scene, SVG, font data, server | Done |
| 1 Page | Edit and print pages with text and empty staves | Done in Chrome |
| 2 One voice | Write and print a melody | Done in Chrome |
| 3 More voices and signs | Complete piano page | Done in Chrome |
| 4 Refinement and exchange | MusicXML, direct PDF, better breaks | Done in Chrome |
| 5 Window, views, MIDI | An editor that is comfortable to use, and reads MIDI | Blocks 1 to 5 done; playing and recording wait for GRAFITE |
| 6 For everybody | A manual and an easy way to install | Begun |

## Phase 0: foundations

- [x] Document format with validation and version
- [x] Operations, transactions, undo and redo; exact fractions
- [x] Scene definition and SVG renderer
- [x] Data extracted from Bravura and Libertinus Serif
- [x] Local server with a strict security policy
- [x] Basic page layout, brought forward from phase 1: margins, free text,
      empty systems, braces and clefs

**Exit check:** undoing a long random session restores the first document, and
a scene appears in the browser. *Met.*

## Phase 1: page

- [x] Page size, orientation, margins, number of pages, ensemble
- [x] Select, add, edit, drag and delete text, with snapping; move between pages
- [x] Layer panel and properties panel; user layers
- [x] Undo and redo in the interface
- [x] Open and save `.mezzo` files, with a recovery copy
- [x] PNG export and PDF through browser print
- [x] Zoom around the pointer, keyboard access to all commands
- [ ] Print check in Firefox

**Exit check:** the print check measures 100 × 100 mm in the PDF; a reopened
file gives the same page; changing from A4 to Letter keeps the title centred.
*Met in Chrome (99.998 mm). Firefox still to be checked.*

## Phase 2: one voice

- [x] Clefs, key signatures, time signatures, barlines, pickup measures
- [x] Notes and rests down to 64ths, dots, accidentals, ledger lines
- [x] Stems, flags, automatic beams
- [x] Spring spacing, justification, automatic line and page breaks
- [x] Mouse and keyboard entry; incomplete and overfull measures are shown
- [x] Insert, delete and clear measures; measure numbers

**Exit check:** a 32-measure melody can be written with the keyboard alone and
prints without collisions. *Met in Chrome. A test also looks for collisions in
25 random pieces of 32 measures.*

Known limits, left for later phases:

None left: phase 4 has closed them.

## Phase 3: more voices and signs

Block 1, done in Chrome:

- [x] Chords: write, select and change single notes
- [x] Ties, also over barlines and between systems
- [x] Tuplets from 2 to 7 notes, with number and bracket
- [x] The page settings stay within reach while writing

Block 2, done in Chrome:

- [x] Two voices per staff: stems, rests, shared heads, seconds, crossings
- [x] Writing in the second voice; hidden rests
- [x] Brackets for groups of parts; choir on two staves

Block 3, done in Chrome:

- [x] Slurs, nested and over any number of systems
- [x] Dynamics, hairpins, articulations, fingering, tempo marks, words
- [x] Lyrics in several verses, chord symbols
- [x] Names of the instruments beside the staves
- [x] Manual offset of signs

**Exit check:** a two-voice piano page compares well with the same page
rendered by Verovio. *Met: Small Waltz, as in the samples and with a second voice in
nine measures of the right hand, compared by eye with Verovio 6.5. Beams, stems,
accidentals and the side of the signs agree. Slurs were made flatter after the
comparison; they still rise more than those of Verovio when they start low.*

Known limits, left for later phases:

- A second voice has no dynamics of its own: marks belong to the staff.
- Lyrics and fingering cannot be moved by hand.

## Phase 4: refinement and exchange

The owner confirmed the order of the blocks. A review of where all the graphic
elements are placed follows once the features are in.

Block 1, editing, done in Chrome:

- [x] Copy, cut and paste notes, within a voice and between staves
- [x] Transposition by interval and by octave, with or without the key
- [x] Notes moved to the other voice or to the staff above or below
- [x] Ends of slurs and hairpins moved with the keyboard

Known limits:

- Copying leaves out tempo marks, barlines and changes of key or time.
- Notes that go to another voice or staff cannot replace notes of other lengths.
- Slurs and hairpins cannot join two staves.
- Selected notes are transposed without a change of key signature.

Block 2, form and breaks, done in Chrome:

- [x] Repeats and endings
- [x] Clef changes inside a piece
- [x] Clef, key and time announced at the end of a system
- [x] Notes moved to other measures when the time signature changes
- [x] Breaks chosen over the whole piece, forced system and page breaks

Known limits:

- No segno, coda, D.C. or D.S. as signs: write them as words.
- Breaks look at systems only. Pages are still filled one after the other.
- Endings are drawn once, over the first staff.
- Clef changes are made from the Measures palette; they cannot be dragged.
- Copying notes does not copy clefs, repeats or breaks.

Block 3, exchange, done in Chrome:

- [x] MusicXML import and export
- [x] Direct PDF, SVG files
- [x] Parts extracted from the score
- [x] Saving over the opened file, where the browser allows it

Known limits:

- Arpeggios, octave lines, pedal signs, cue sizes and tremolos between two notes are not
  in the document, so importing leaves them out and says so.
- Voices after the second are imported but not drawn.
- Transposing instruments keep their written notes and lose the transposition.
- Programs without web fonts, such as Inkscape, show the texts of an SVG file in
  another font unless Libertinus Serif is installed.
- Not tried yet: opening our files in MuseScore itself.

**Exit check:** a piece exported to MusicXML and imported again keeps its notes,
durations, voices and supported signs. *Met: the samples and 60 random piano pieces
come back the same. The 453 MusicXML files of MuseScore's own tests can all be opened;
what they become when exported again is valid for the W3C schema. Verovio and music21
read our files.*

Review of version 0.9.0, done in Chrome, with 654 scores of the music21 corpus:

- [x] Note entry stays quick in long scores
- [x] Staves and systems as close as their shapes allow; the room left on a page goes
      also between staves
- [x] Hairpins that start and end at any moment
- [x] Grace notes, ornaments, trill lines, tremolos on one note
- [x] Empty measures joined in one rest, always in parts
- [x] Import: titles without a label, signs moved on the page by other programs
- [x] Words that stay on the page; signs clear of ties; music clear of the copyright line

Known limits:

- Accidentals over trills are not in the document.
- An ornament goes always above, except in a second voice.
- Grace notes are smaller by a fixed amount and stay with their note: they cannot stand
  before a rest.
- Voices after the second are still not drawn.

## Phase 5: window, views and MIDI

Block 1, the window, done in Chrome:

- [x] Palettes on the left for what can be written, tabs on the right for what can be changed
- [x] Select and Write always in sight; durations from the longest
- [x] Help in a window of its own, with a search
- [x] A window for new scores: templates, key, time, title
- [x] White page at the start; margins of 20 mm in new scores
- [x] Place kept for playing and recording

Known limits:

- Templates are fixed. Users cannot add their own.

Block 2, views, done in Chrome:

- [x] Pages one under the other, side by side, or two at a time
- [x] Full screen for playing, with pages turned by a click or the arrows

Known limits:

- In full screen, pages are always whole. On a small screen, larger music needs a smaller page
  size or a larger staff.
- Not tried with a real pedal.

Block 3, instruments, done in Chrome:

- [x] Instruments added, removed and moved in a score with notes
- [x] Brackets joined and split

Known limits:

- An instrument keeps the number of staves it started with.
- Transposing instruments show the notes as they are written.

Block 4, MIDI, done, and tried with an M-Audio Axiom 49. Quantisation is left to GRAFITE. Mezzoforte reads music that already fits a
grid, from a file or, with the same code, from a stream of GRAFITE.

- [x] MIDI files from **Open…**, with a choice of tracks, staves and hands
- [x] Notes from a MIDI keyboard, one step at a time, without quantisation

Known limits:

- Loudness, pedal, tempo changes inside a measure, lyrics and chord symbols of a MIDI file are not read.
- Two voices for each staff at most. A third line joins the closest one.
- Drums stand on a staff at their usual places, with ordinary heads.
- Free performances are not transcribed.

Block 5, a review of graphic placement on real pages, with Verovio as a second opinion:

- [x] Slurs shaped by the notes under them, closer to their ends
- [x] Air between the systems of a last page; music clear of texts at the foot
- [x] Clefs inside a measure, words beside dynamics, rests with many hooks, hyphens at the start of a system
- [x] A second voice alone on its staff
- [x] The corpus check also looks at slurs, beams and page texts

Known limits:

- A beam goes over a clef that changes inside its group, as in most programs.
- Slurs may still touch an accidental at their very ends.

Later:

- [ ] Recording in real time, when the quantisation of GRAFITE is ready
- [ ] Score playback through `grafited`

**Exit check:** a MIDI file written from one of the samples comes back with its notes,
durations and staves. Playback needs the musical transport that the GRAFITE core does
not have yet; import and step entry do not.

## Phase 6: for everybody

In this order, one block at a time:

- [x] Name, logo and documents in the form that the GRAFITE tools share; a README with pictures;
      a user guide of its own
- [x] An easy way to install on macOS, Linux and Windows, without compiled packages: pip or pipx,
      from GitHub
- [x] The user guide with pictures, and a first score checked step by step in the editor
- [x] The first public release, 0.18.0, with [notes](../CHANGELOG.md) on what changed
- [x] A web version, on <https://grafite-audio.org/mezzoforte/>
- [x] Whole measures: several at once, cut, inserted between the others, from score to score
- [ ] A menu on the right button of the mouse
- [ ] Tabs for several scores
- [ ] The list of small corrections of the owner
- [ ] Perhaps PyPI, for a shorter command

Compiled packages are left out for now. Other platforms, such as tablets, or a
program without a browser can be weighed then.

## Risks

| Risk | Countermeasure |
| --- | --- |
| Engraving rules never end | A closed list for each phase; the rest waits |
| Mediocre note spacing | Reference pages compared with Verovio |
| Model unfit for voices or MIDI | Voices, fractions and stable ids from phase 0 |
| Slow layout on long pieces | Measure in every phase; update by system only if needed |
| Different PDFs across browsers | Print check sample; direct PDF can move to phase 2 |
| Graphic regressions | Reference scenes in the tests |

## Settled questions

| Question | Answer |
| --- | --- |
| Reference browsers? | Chrome on macOS; Firefox checked later on macOS and Linux; Safari not planned |
| Project licence? | LGPL 3 or later, like the GRAFITE core. Until 0.16.0 it was LGPL 2.1 |
