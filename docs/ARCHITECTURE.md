# Mezzoforte architecture

Mezzoforte is a web page that turns a JSON document into printed music. A
layout engine computes a scene, a list of shapes in millimetres, and a renderer
draws it. The page on screen is always a result, never the source.

## Decisions

| Topic | Choice | Reason | Rejected |
| --- | --- | --- | --- |
| Source of truth | JSON document | Undo, saving and tests do not depend on the page | The SVG as the document |
| Layout engine | Our own, growing in small steps | Fine control over anchors and dragging | Verovio, which controls its own layout |
| Screen output | SVG | Sharp at any zoom, elements can be selected | Canvas, where both must be rebuilt by hand |
| Music symbols | SMuFL font converted to outlines | Same shape on screen, in PNG and in PDF | Font text, which depends on the browser |
| Layers | Order, visibility, lock, export | They organise the page without deciding positions | Layers as the main structure |
| Durations | Exact fractions | Tuplets add up without error | Decimals or ticks |
| Undo | Immutable documents, kept before and after each step | No inverse code to get wrong; unchanged parts are shared | An inverse for each operation |

## Scope

The first useful version writes and prints scores by hand. MIDI came last: files,
and notes from a keyboard one step at a time.

Out of scope for now: quantisation, audio playback, collaboration, phones,
early or graphic notation, tablature.

## Architecture

```mermaid
flowchart LR
  E[Editor<br>mouse, keys, panels] --> O
  F[Font data<br>outlines, metrics] --> L
  subgraph Core: no browser access
    direction TB
    O[Operations] --> D[Document] --> L[Layout] --> S[Scene]
  end
  S --> V[SVG<br>screen and print]
  S --> C[Canvas<br>PNG]
  S --> P[PDF<br>direct file]
  D <--> M[MusicXML]
  V -->|a click returns an element id| E
```

Data flows one way. Nothing edits the SVG to change the score. `web/model` and
`web/layout` never use the DOM, and a test enforces it; that is why they run in
Node and could later drive another front end.

### Conventions shared with the GRAFITE tools

Mezzoforte is one tool of a suite. The name, the logo, the colours and the form of the documents
follow rules that all of them share: see [DEVELOPMENT](DEVELOPMENT.md#part-of-grafite). For the code:

- Plain JavaScript, HTML and CSS, with the same dark palette.
- A Python server on `127.0.0.1` that checks `Host`. It only reads files.
- A strict content security policy. `style-src 'self'` blocks `style`
  attributes, so generated SVG uses presentation attributes only. Changing
  `element.style` from a script is allowed.
- The port is fixed (8770), because browser storage belongs to an origin that
  includes the port.

## Document

[FILE_FORMAT.md](FILE_FORMAT.md) describes every field. The main ideas:

- The file holds only what the user decided. Positions, automatic beams and
  line breaks are computed.
- Every list member has an id, unique in the document. Selection, anchors and
  operations use ids, never positions in a list.
- Written pitch is kept, not a MIDI number: C♯ and D♭ stay different.
- A measure that is incomplete or too full is a musical state to show to the
  user. It does not make the file invalid.

### Operations and undo

All changes use three operations: `insert`, `remove` and `set`. A user action is
one transaction of one or more operations. `History.commit` applies it,
validates the result and refuses it as a whole if the document would become
invalid. Repeated nudges of one element merge into a single undo step.

Validation runs on the whole document at every commit. It took about 15 ms for
5,120 notes in a first measurement in Node. If that becomes a limit, validation
can follow the changed paths.

## Page

Pages use millimetres, with the origin at the top left. Music uses staff
spaces: with a 7 mm staff, one space is 1.75 mm. Changing `staffHeight` scales
all music together.

### System distribution

Systems are placed at the minimum distance until no more fit, then spread so
that the last one ends at the bottom margin. An A4 page with 15 mm margins and
a 30 mm header leaves 237 mm for music:

| Ensemble | System height | Minimum distance | Systems on page 1 |
| --- | --- | --- | --- |
| One staff | 7 mm | 11 mm | 13 |
| Piano, staves 9 mm apart | 23 mm | 13 mm | 6 |

A document without measures is manuscript paper, or a white page: empty systems fill
`blankPages` pages.

### Layers

| Layer, from the bottom | Contents | Can be reordered |
| --- | --- | --- |
| `background` | Images, watermarks | Yes |
| `staves` | Staff lines, barlines, braces | No |
| `music` | Clefs, notes, rests, beams, articulations, slurs | No |
| `annotations` | Dynamics, hairpins, fingering, lyrics, chord symbols, tempo, measure numbers | No |
| `text` | Title, authors, copyright, free text | Yes |
| User layers | Free items | Yes |

Selection marks and guides belong to the editor. They are not part of the scene
and are never exported. Hiding a layer never moves anything, and each layer
decides separately whether it is exported.

### Anchors

- **Free items** refer to a margin or to the centre between margins, plus an
  offset in millimetres. They can appear on one page, on all, or on all but the
  first. A centred title therefore stays centred when the page size changes.
- **Musical items** will refer to a note, measure or staff. The engine computes
  their position; dragging stores only an offset in staff spaces, and
  "Reset position" removes it.

Titles, subtitles, composers and lyricists anchored to the top margin reserve
space: the first system starts below the lowest one. Other text overlaps
without moving the music.

## Scene

| Primitive | Main fields |
| --- | --- |
| `line` | `x1 y1 x2 y2 width` |
| `glyph` | SMuFL `name`, origin `x y`, `space` (size of a staff space) |
| `polygon` | `points`; used for beams |
| `path` | `d`, a list of move, line, curve and close commands; used for ties |
| `text` | `content`, baseline `x y`, `size`, `align`, `bold`, `italic` |
| `group` | `items`, `box` (the area that selects it) |

Images will add `image`. Primitives carry the
`id` of the document element they come from and a `role`, such as `clef`.
Coordinates are rounded to 0.0001 mm, so scenes can be compared.

Each page also has `slots`: where every measure of every staff is, with the
position of its events and whether it is full. The editor uses them for clicks
and for the insertion point; renderers ignore them. The scene returns warnings
too, such as a system taller than the page, and the editor shows them.

## Layout of music

`web/layout/music` works in steps, in staff spaces. Only the last one uses
millimetres.

1. **Interpretation** (`interpret.js`): start of each event, visible
   accidentals, stem directions, beam groups, whether each measure is full.
2. **Cells** (`cells.js`): the events that start together on a staff, one for each
   voice, are composed together. A cell places heads, accidentals and dots, and
   knows how far it reaches to the left and right.
3. **Springs** (`spacing.js`): events that start together, on all staves, share
   a column. Between columns there is an ideal space, from the duration, and a
   minimum, from the shapes.
4. **Systems** (`systems.js`): the breaks are the cheapest path over the whole
   piece, where a system costs more the further its springs are from their natural
   force. Forced breaks limit the choice. The springs then stretch to the right
   margin. A last system less than 70% full keeps its natural width.
5. **Drawing** (`shapes.js`): beams need the final positions, so they come here.
6. **Signs** (`marks.js`): each kind goes outside the ones already there. A
   skyline, the list of boxes drawn so far on the staff, tells how far.
7. **Pages** (`../layout.js`): staves and systems stand as close as their
   outlines allow, so a low note may use the room beside a high one. Every page but the
   last is spread to its full height: most of the room goes between systems, less between
   parts and little inside a part. The last page takes the distances of the page before; an
   only page gets some air between its systems. Ink may enter the bottom margin a little, but
   never a text there.

The spacing rule is the one that
[LilyPond documents](https://lilypond.org/doc/v2.27/Documentation/notation/horizontal-spacing-overview):
each doubling of a duration adds 1.2 staff spaces, and the base duration, an
eighth note at most, gets 2.4. A quarter then gets 3.6, a half 4.8 and a whole
note 6.0.

A cell is the only place that knows about two voices. Spacing, systems and pages
see just its size, and what comes later, such as slurs and dynamics, can rely on
the final positions.

### Engraving rules

- **Stems** are 3.5 spaces long and reach the middle line from ledger lines. The
  note farthest from the middle decides the direction; a tie goes down.
- **Beams** join eighths over half a measure in 4/4 and over the whole measure in
  3/4. Shorter notes are joined by beat, and compound metres in groups of
  three. Beams are flat when an inner note is the closest to them.
- **Accidentals** last to the end of the measure, on their own octave, for both
  voices of the staff.
- **Ties** bow away from the stem. In a chord the upper ones go up and the lower
  ones down. A tie over a system break is drawn in two halves.
- **A tied note** repeats no accidental, and later notes of its measure do not
  inherit it.
- **Tuplets** show a bracket unless a single beam joins all their notes.
- **Two voices** point their stems, ties and tuplets outwards: the first up, the
  second down. This happens only in measures where the second voice has
  something to show. A second voice in a measure where the first was never written is alone:
  free stems, and no rest for the first.
- **Voices that meet:** equal notes share one head. A second puts the lower voice
  to the right, so that the stems meet. Crossed voices put the first one to the
  right. Different values on the same pitch stand side by side.
- **Rests of two voices** leave the middle and keep clear of the other voice. Two
  equal rests become one.
- **Articulations** go on the side of the heads, marcato and fermata above.
  Staccato and tenuto stand in a space, never on a line. With two voices, all go
  outwards.
- **Ornaments** go above, outside the articulations, and below only in a second voice.
- **Grace notes** have 65% of the size and stems up, down in a second voice. They stand right
  before their note, or right before what follows it. They take part in the spacing and
  in the accidentals of the measure. Their slur goes to the side of the heads.
- **A trill line** ends before the next note or barline. Repeated notes share one line.
- **Joined rests** stop at any signature, clef, repeat, ending, break or mark.
- **Slurs** go above, unless all their stems point up. Of the curves that clear
  what is under them, the one that changes least is drawn: rounder at one side first, and only
  then with its ends further from the notes.
- **From the notes outwards** come fingering, slurs, dynamics with hairpins and
  words, lyrics below, chord symbols and tempo marks above. Dynamics go above the
  staff when it has lyrics.
- **Dynamics close to each other** share one line. A hairpin follows time, not notes: it
  may begin or end between two of them. It stops before the dynamic it leads to.
- **Words near the end of a system** begin earlier, to stay on the page.
- **A tie** pushes the articulations on its side outwards.
- **Lyrics** are centred under the notes and take part in the spacing, so
  syllables never touch. Chord symbols do the same above the staff.
- **A change to C major** cancels the old signature with naturals. Other changes
  show only the new one.
- **The last barline** is final unless the measure says otherwise.
- **A hyphen** at the start of a system is left out where it would touch the syllable.
- **A clef that changes** is smaller. At the start of a measure it stands before the
  barline, so at the end of a system it also announces the change.
- **New signatures** at the start of a system are announced after the last barline of
  the one before, unless that barline is final.
- **Repeats that meet** share one barline. Where a system or a new signature comes
  between them, each has its own, and the start follows the signature.
- **Endings** stand at one height over the first staff. The bracket closes where the
  music goes back or stops. Repeats played more than twice show how often.
- **A page ended by a forced break** is spread only if it was almost full.

## Fonts

`tools/extract_fonts.py` runs once and its output is committed.

- **Music:** outlines, bounding boxes and engraving defaults of 92 Bravura
  symbols. SMuFL metadata also gives the
  [points where stems and flags attach](https://www.w3.org/2021/03/smufl14/specification/glyphswithanchors.html).
- **Text:** Libertinus Serif in four styles, limited to Latin characters,
  punctuation and accidentals, with character widths. The widths ignore
  kerning. They size selection boxes, while the renderer aligns text on its
  anchor. In the samples the difference is below 0.2 mm.

## Editor

`web/editor/commands.js` and `geometry.js` hold everything that can be decided
without a browser: what each command does to the document, hit tests, snapping.
The rest of `web/editor` connects them to the page.

- **Hit tests use the scene**, not the DOM. A click finds the topmost text whose
  layer is visible and unlocked, even under a staff.
- **A drag moves only a preview.** The document changes once, on release. Esc
  gives up. Text shown on a single page can be dropped on another one.
- **Text cannot be lost off the page.** At least 5 mm of it stays inside.
- **Changing an anchor keeps the text in place**, so the offset is recomputed.
- **Pages that did not change keep their elements**, which limits redrawing.
- **Panels refresh in place**, so the keyboard focus survives each change. After a click
  with the mouse, instead, the focus goes back to the music and the keys go on.

### The window

One rule decides where a command goes: **the left inserts, the right changes, the top
holds the document, the mode and the view.**

- **Palettes** (`palettes.js`), left: notes, signs, text, measures. They act on the selected
  notes or, while writing, on the last one. A palette stays where the user left it, with two
  exceptions: writing opens the notes, and a click beside the notes opens the measures.
- **Tabs** (`properties.js`), right: selection, score, page, layers. Selecting something
  opens the first one. Its name never changes, and with nothing selected it says what to do.
- **Modes** are two buttons that always show which one is on. A click on a duration with
  nothing selected starts writing.
- **The menu of the right button** (`context-menu.js`) repeats commands that are elsewhere, each
  with its key, so it also teaches the keys. The click first selects what is under the
  pointer, unless it is selected already. Pasting from the menu has to read the clipboard, which the browser
  may refuse; then it pastes what was copied in the same window.
- **Playing and recording** have their place in the top bar, switched off for now.
- **The help** is a window without a lock on the rest, so it can stay open while writing.
- **Templates** (`templates.js`) are functions that build a score, not files, so the choices
  of the window go into all of them. A white page is a score without measures and without
  empty staves: the first note adds both.

Both panels can be closed, and the browser remembers it.

**Instruments** (`instruments.js`) can change at any time. A new one goes to its usual place,
in the order of chamber music: winds, voices, strings, keyboards. Its measures need no
data, because a staff without events rests. Tempo marks belong to everybody, so they
follow the first staff. An instrument that moves inside a bracket stays in it; one that
passes its edge leaves it.

**Views.** The arrangement of the pages is only a matter of style sheets: every command works
on the page under the pointer, wherever it is. Full screen (`perform.js`) is apart from the
editor. It shows the pages as they print, one or two depending on the shape of the
screen, takes all the keys for itself and asks the browser to keep the screen on.

| Gesture | Effect |
| --- | --- |
| Click, Shift+click, rubber band | Select, add, select an area |
| Click beside the notes, Shift+click | Choose a measure, more measures |
| Right click | Select what is there and show its menu |
| Drag | Move; snaps to margins and centre, Alt turns snapping off |
| Arrows, Shift+arrows | Move by 0.5 mm or 5 mm; repeated moves are one undo step |
| Double click, Enter | Edit in place; Ctrl/Cmd+Enter or a click elsewhere confirms, Esc cancels |
| T, then a click | Place free text |
| Alt+Page Up, Alt+Page Down | Score before, after |
| J, K | Next, previous text |
| Delete | Delete |
| Ctrl/Cmd+wheel, +, -, 0 | Zoom at the pointer, in, out, 100% |
| Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z | Undo, redo |

### Writing notes

Note entry is a mode of its own, because single letters are commands outside it.
An insertion point shows where the next event goes.

- **A written measure is always full.** A new event replaces what was there for
  its duration, and what is left over becomes rests. A staff without events in a
  measure rests for the whole measure and stores nothing. A silent second voice
  is not drawn at all.
- **The second voice can start anywhere.** Where a voice rests, the insertion
  point also stops at the beats of the other tracks.
- **Deleting a rest hides it** where the staff has two voices. Writing there
  brings it back.
- **A note that does not fit continues in the next measure**, tied, split into
  as many notes as it takes. Inside a tuplet it is refused with an explanation.
- **Tied notes change pitch together**, because they sound as one.
- **A tuplet is a unit.** Notes written inside join it. A longer note from
  outside replaces all of it. When only rests are left, it dissolves.
- **The first note fixes the value of the tuplets** that follow: triplets of
  eighths can then hold a quarter and an eighth.
- **The octave** is the one nearest to the previous note.
- **A new note follows the key** and the accidentals before it in the measure.
- **Deleting** leaves rests. In an overfull measure, what sticks out goes away.
- **A new time signature** moves the barlines, not the notes: up to the next
  signature the music flows into new measures, notes are divided and tied where
  needed, and notes tied only because of an old barline are joined again. Repeats,
  clefs, keys and marks go to the measure where their moment falls. If the last new
  measure is not full, rests complete it and what follows starts later. Measures
  with a length of their own stay as they are.
- **Music that cannot flow**, because a tuplet would be cut, stays in its measures.
  This and opened files are the only sources of incomplete or overfull measures.
  They are tinted on screen, never in print.

| Key | While writing | With notes selected |
| --- | --- | --- |
| A–G, 0 | Write a note, a rest | – |
| 1–7, . | Choose the next duration, dot | Change the duration |
| Shift+A–G | Add a note above the last chord | The same for one selected chord |
| T | Tie the last note to a new one | Tie to the next note, or untie |
| U | Start or stop triplets | – |
| ↑ ↓, with Shift | Move the last note by a step, an octave | Move the notes |
| + − | Last note up or down a semitone | The same for the notes |
| ← → | Move the insertion point | Select the previous or next event |
| Alt+↑ ↓ | Change staff | – |
| V | Change voice | – |
| Backspace | Take back the last note | Turn the notes into rests |
| Click, drag | Write at that height; with Shift, add to the chord | Select; drag to change the pitch |

A click on the head of a chord selects that note alone; a click on its stem
selects the chord.

### Copying, moving and transposing

- **The clipboard holds a fragment**: a stretch of music without measures, as JSON
  text. It uses the copy, cut and paste events of the browser, which need no
  permission. Pasted text is checked by the validator of documents first.
- **Pasting replaces a whole stretch**, in every voice that was copied; moments
  where a voice had nothing selected become rests. Notes over a barline are
  divided and tied. Tuplets are copied whole and refused where they would cross a
  barline.
- **Whole measures are a small score**: the clipboard holds a valid document with
  the clef, key and time that hold at its start, so nothing else has to check it.
  Breaks and the last barline stay behind.
- **Inserted measures change nothing around them.** Signatures and clefs are
  written only where they differ, and again after the new measures. Only a tie
  over the place where they go is lost; slurs and hairpins go on over them.
- **Marks go along** when a whole event of their staff was copied. Tempo marks and
  signatures stay. Cutting leaves a mark where another note still needs it.
- **Moving never loses notes.** To the other voice or another staff, notes replace
  rests or join notes that start and end with them; anything else is refused.
  The pitch stays the same, and tied notes move together. A slur whose
  ends would be on two staves goes away, and the status line says so.
- **Intervals have a written name.** A note that would need three sharps or flats
  takes the name of the next step. Where a new key would have more than seven,
  the music under that key takes the other name of the same sound. Percussion
  staves are not transposed.

| Key | Effect |
| --- | --- |
| Ctrl/Cmd+C, X, V | Copy, cut, paste |
| V, with notes selected | To the other voice |
| Alt+↑ ↓, with notes selected | To the staff above, below |
| Alt+← →, with a slur or hairpin selected | Move its end; with Shift, its start |

### Signs

Two ideas cover all the signs. A **mark** (dynamic, hairpin, words, chord symbol, tempo)
stands at a moment of a staff, so it survives when the notes under it are written
again. A hairpin also has the moment where it ends. A **slur** joins two events and goes
away with either of them. Articulations, ornaments, grace notes, lyrics and fingering are
part of the note.

The layout places every sign. A drag stores only the distance from that place,
in staff spaces, so a moved sign still follows its music when the layout changes.

Texts, notes and signs are never selected together, because their commands differ.
A click touches a slur only near its curve: its box covers many notes.

| Key, with notes selected | Effect |
| --- | --- |
| S | Slur from the first note to the last, or to the next one; again, remove it. While writing: start, then end |
| Shift+S, N, V, O, T | Staccato, tenuto, accent, marcato, trill |
| / | Grace note, selected at once; on a grace note, another one after it |
| <, > | Hairpin |
| L, H | Lyrics, chord symbols, in a field that moves from note to note |

### Speed

In a first measurement in Node, 500 measures on 12 pages took about 50 to 100 ms
to lay out, 10 to 15 ms to validate and 6 ms for the command itself. With version
0.7.0, in 500 measures of eighths, pasting 8 measures takes about 45 ms, moving them
to the other voice 35 ms and transposing the piece 50 ms.
Version 0.8.0 adds about 10 ms to the layout; new barlines for all of it take 300 ms. The target
is less than 50 ms for ten pages.

A key costs more than the layout when the panels ask questions about the whole score, so
the answers are remembered for each document. In version 0.10.0 a key takes about 30 ms in
a piano piece of three pages, 70 ms in a song of four and 170 ms in a quartet of 26. If longer pieces feel slow, the next step is
to lay out only the systems that changed.

### Open scores

`web/main.js` holds the list of the open scores and the current one. Each has its own history,
name and file, and keeps selection, zoom and scroll while another is in view; panels, view and
pointer exist once and always work on the current one. Leaving a score ends what was being done,
so note entry never runs in a score that cannot be seen. The layout of each score is kept, so
coming back is quick. The blank page of the start gives its place to the first score.

### Recovery copies

Changes that are not saved go to the browser storage shortly after each edit, one copy for each
open score, and come back at the next start. Only one tab of the browser at a time may use the
copies, so two never overwrite each other; the second one says so. The storage holds about
5 MB: when a score does not fit, the status line says which, and the browser asks before the page closes.

### Saving

Chrome lets a page write to a file that the user chose. Save then keeps writing to
it, and asks before it replaces a file that another program has changed since.
Elsewhere saving downloads a copy, and the page cannot know whether the user kept it.
An imported MusicXML file is never written over: it becomes a new score.

## Exchange

MusicXML 4.0, partwise. The writer follows the conventions of MuseScore: voices 1 to
4 for the first staff of a part and 5 to 8 for the second, titles in `<work>`.
Its output is valid for the W3C schema.

The reader accepts what other programs write, and is lenient: it fills gaps
with rests, repairs rounded durations and names tuplets that are not marked. What
the document cannot hold is left out and listed for the user. Line breaks are kept
only from Mezzoforte files, because other programs write all of theirs. Offsets
set by hand, layers and free texts do not go through MusicXML.

**MIDI files** hold keys pressed and released, not notation. `midi-file.js` reads the bytes, and
`midi-read.js` makes a score in these steps:

1. Measures from the time signatures. One that comes early makes an irregular measure.
2. The grid. Each quarter counts in two or in three, whichever is closer to its notes. This is
   not quantisation: there is no search for the beat, and the user hears how many notes were far.
3. Hands and voices. At each moment the notes are cut in two, from the top. The search keeps
   the 32 best ways so far and weighs reach, leaps, crossings, and notes cut short.
4. Chords. A short silence before the next note comes from the touch, so it is closed.
5. Values that show the beat, with ties, and names that suit the key.

A stream from GRAFITE, already quantised, can enter at step 3.

**A MIDI keyboard** only gives pitches. `midi-keyboard.js` turns its messages into chords and
rests, and `note-input.js` writes them like any other note. While a chord grows it is
written again from the document before it, so measures and ties are those of a chord written
at once, and it undoes in one step.

**Parts** are separate documents. They keep titles, tempo marks and everything of
their staves, and lose free texts, brackets and forced breaks.

## Export

| Format | Method | Phase |
| --- | --- | --- |
| `.mezzo` | Downloaded file, plus a recovery copy in the browser | 1 |
| PNG | Scene drawn on a canvas, 150 to 600 DPI, with the resolution recorded in the file; A4 at 300 DPI is 2480 × 3508 pixels | 1 |
| PDF | Browser print, vector, page size set with `@page` | 1 |
| PDF | File written directly from the scene, with embedded fonts and searchable text | 4 |
| SVG | One page per file, with its fonts inside | 4 |
| MusicXML | Written from the document, not from the scene | 4 |

`web/render/pdf.js` writes the PDF without libraries. Every music symbol is one shared
shape, and text uses the TrueType files in `web/fonts`, cut down to the characters
of the document. The same block of staves measures exactly 100 mm. Characters that
the font lacks become a question mark, and the status line lists them. Text ignores
kerning, like the widths of the layout.

[`@page` support](https://caniuse.com/css-paged-media) is good in current
browsers, but the paper size must be checked in each one. The sample
`print-check.mezzo` holds a block of staves of 100 × 100 mm to measure in the
PDF. In Chrome it measures 99.998 mm both ways.

Printing fills a separate area with the export version of the pages, also when
the user prints from the browser menu. Layers follow their "Print" switch, not
their visibility on screen.
