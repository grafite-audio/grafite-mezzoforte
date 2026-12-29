# Mezzoforte implementation plan

Six phases, each closed by a concrete check. Phase 1 gives the first usable
prototype; from phase 2 the editor writes real music.

| Phase | Result | Status |
| --- | --- | --- |
| 0 Foundations | Document, undo, scene, SVG, font data, server | Done |
| 1 Page | Edit and print pages with text and empty staves | Done in Chrome |
| 2 One voice | Write and print a melody | Done in Chrome |
| 3 More voices and signs | Complete piano page | Done in Chrome |
| 4 Refinement and exchange | MusicXML, direct PDF, better breaks | |
| 5 MIDI | From a performance to a score | |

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
- [ ] Print check in Safari and Firefox

**Exit check:** the print check measures 100 × 100 mm in the PDF; a reopened
file gives the same page; changing from A4 to Letter keeps the title centred.
*Met in Chrome (99.998 mm). Safari and Firefox still to be checked.*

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

- A shorter time signature marks the full measures as overfull. It does not move
  notes to other measures (phase 4).
- No clef changes inside a piece, and no warning signatures at the end of a
  system (phase 4).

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

- Notes cannot move from one voice or staff to another (phase 4).
- Slurs and hairpins do not change their ends: remove them and draw them again.
- A second voice has no dynamics of its own: marks belong to the staff.
- Lyrics and fingering cannot be moved by hand.
- Saving always downloads a new file.

## Phase 4: refinement and exchange

Not started. The blocks and the notes below are a proposal.

Block 1, editing:

- [ ] Copy, cut and paste notes, within a voice and between staves
- [ ] Transposition by interval and by octave, with or without the key
- [ ] Notes moved to the other voice or to the staff above or below
- [ ] Ends of slurs and hairpins moved with the keyboard

*Notes.* `enterEvent` in `notes.js` already keeps measures full, handles tuplets and
splits notes at barlines: pasting should go through the same code. Signs and
lyrics attached to the notes go along. The clipboard holds a small document fragment as JSON text, so it also
works between tabs. Block 1 comes first because every longer piece needs it.

Block 2, form and breaks:

- [ ] Repeats and endings
- [ ] Clef changes inside a piece
- [ ] Clef, key and time announced at the end of a system
- [ ] Notes moved to other measures when the time signature changes
- [ ] Breaks chosen over the whole piece, forced system and page breaks

*Notes.* Clefs now belong to the staff and need a list of changes by measure and
onset; `interpret.js` and `noteAtPosition` are the places that ask for the clef.
Better breaks replace only `breakSystems`: a shortest path over the possible breaks,
with the stretch of the springs as cost.

Block 3, exchange:

- [ ] MusicXML import and export
- [ ] Direct PDF, SVG files
- [ ] Parts extracted from the score
- [ ] Saving over the opened file, where the browser allows it

*Notes.* PDF is one more renderer of the scene: vector paths for the music symbols
and embedded, subsetted fonts for the text. MusicXML needs the repeats and the clef
changes of block 2, so it comes after them.

**Exit check:** a piece exported to MusicXML and imported again keeps its notes,
durations, voices and supported signs.

## Phase 5: MIDI

- [ ] MIDI file import, quantisation with adjustable settings
- [ ] Separation of hands and voices, choice of accidentals
- [ ] Recording from a keyboard with a metronome
- [ ] Score playback through `grafited`

**Exit check:** a recorded performance becomes a score that can be corrected and
quantised again. Playback needs the musical transport that the GRAFITE core does
not have yet; import and quantisation do not.

## Risks

| Risk | Countermeasure |
| --- | --- |
| Engraving rules never end | A closed list for each phase; the rest waits |
| Mediocre note spacing | Reference pages compared with Verovio |
| Model unfit for voices or MIDI | Voices, fractions and stable ids from phase 0 |
| Slow layout on long pieces | Measure in every phase; update by system only if needed |
| Different PDFs across browsers | Print check sample; direct PDF can move to phase 2 |
| Graphic regressions | Reference scenes in the tests |

## Open questions

| Question | Proposal | Needed for |
| --- | --- | --- |
| First repertoire? | Melody with chord symbols, then piano | Phase 2 |
| Reference browsers? | Chrome and Safari on macOS; Firefox checked | Phase 1 |
| Project licence? | Same as GRAFITE | First public release |
