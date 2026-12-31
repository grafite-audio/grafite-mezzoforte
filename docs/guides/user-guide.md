# Using Mezzoforte

How to write, change and print a score. To install and start the program, see the
[README](../../README.md#quick-start). In the editor, **?** opens a help with every key and a search.

## Find your way

- **At the start**, choose a template, a file or an example. **File > New…** opens the
  same window.
- **On the left** is what you can write, in four palettes: notes, signs, text, measures.
  Click the open palette again to close it.
- **On the right** is what you can change, in four tabs: the selection, the score with its
  instruments and staves, the page, the layers.
- **Select** and **Write** are the two modes. **Esc** goes to the first, **N** to the second.
- **?** opens the help, with a search. It can stay open while you work.

- **View** arranges the pages one under the other, side by side or two at a time. The button
  with the four corners shows whole pages in full screen, for playing: turn them with a
  click, the arrows, Space or a pedal that sends these keys.

The buttons to play and record are only a place kept free: they do nothing yet.

## Write a melody

1. Press **N**, or the **Write** button. A blank page gets four measures; more
   are added as you write.
2. Choose a duration with the digits: **5** is a quarter, **4** an eighth,
   **6** a half. **.** adds a dot.
3. Type the notes with **A** to **G**, and rests with **0**. Or click on the staff.
4. **↑** and **↓** move the last note, with Shift by an octave. **+** and **−**
   raise or lower it by a semitone. **Q** gives it its other name, such as D♭ for C♯.
5. **Shift** with a letter, or with a click, adds a note to the last chord.
6. **T** ties the last note to a new one of the chosen duration. A note too long
   for its measure continues in the next one by itself.
7. **U** starts and stops triplets. The first note you write sets their value.
   Other tuplets are in the Notes palette.
8. **V** changes between the two voices of the staff. The insertion point of the
   second voice is green, and stops at every beat of the first one.
9. Press **N** or **Esc** to stop.

The same keys change notes selected with a click. Click a measure beside its
notes to change its time, key, clef or barline in the Measures palette.

## Copy, move and transpose

- **Ctrl/Cmd+C**, **X** and **V** copy, cut and paste notes with their signs, also
  between tabs. Pasted notes go to the insertion point, to the first selected note
  or to the measure you clicked, and replace what is there. Click a measure beside
  its notes to copy all of it, for one staff.
- **V** moves the selected notes to the other voice, **Alt+↑** and **Alt+↓** to the
  staff above or below. They go where there are rests, or join notes of the same
  length. Otherwise nothing changes, and the status line says why.
- **Transpose…** moves the selected notes, from the **Selection** tab, or the whole piece
  from the **Score** tab, with its key
  signatures, by an interval. Chord symbols follow.

## Shape the piece

Click a measure beside its notes, or select notes in it. The Measures palette then has:

- **Time signature**: the music flows into the new measures, up to the next
  signature. If a tuplet would be cut, the notes stay in their measures.
- **Clef from here on**: changes the clef from the selected note, or from the start
  of the measure.
- **Repeat starts here** and **Repeat ends here**, with how often it is played.
- **Ending**: `1`, `1, 2` or `1-3`. Select notes in all its measures first.
- **After this measure**: a new system or a new page.

## Choose the instruments

The **Score** tab lists them from the top, with their names and short names. You can add
one, move it with **↑** and **↓**, or remove it with its music, at any time: a new
instrument goes to its usual place and rests until you write in it. **[** joins an
instrument with the next one with a bracket. All notes are the written ones: transposing
instruments are not transposed for you.

## Add signs

Select one or more notes, then use the Signs and Text palettes or
these keys:

- **S** draws a slur from the first selected note to the last. While writing, it
  starts a slur at the last note and, pressed again, ends it there.
- **Shift** with **S**, **N**, **V** or **O** adds staccato, tenuto, accent or marcato,
  with **T** a trill. The Signs palette has the other ornaments, trill lines and tremolos.
- **/** adds a grace note before the selected one, with its slur. **↑** and **↓** then give
  it its pitch, the digits its duration, and **/** adds another after it.
- **<** and **>** draw a hairpin under the selected notes; one long note is enough. Its ends
  move by beats, so two hairpins fit under one note.
- **L** writes lyrics: Space goes to the next note, **-** divides a word, **_** holds
  a syllable, **↑** and **↓** change verse. You can also paste a whole text, with
  hyphens between syllables.
- **H** writes chord symbols. Type `Bb7` or `F#m`: the signs become ♭ and ♯.

Every sign finds its own place. Click a slur, a hairpin or a mark to select it,
then drag it or use the arrows; **Reset position** puts it back. Tempo marks are
in the Text palette, instrument names in the **Score** tab.
**Alt+←** and **Alt+→** move the end of a selected slur or hairpin; with Shift, its
start.

## Save, export and exchange

- **Save** writes to the file you opened, in Chrome and the browsers based on it.
  The first time it asks where. **Save as…**, or Ctrl/Cmd+Shift+S, asks again.
  Firefox downloads a new copy each time.
- **Export…** writes PDF, SVG, PNG, MusicXML or a Mezzoforte file, of the full score,
  of one part or of every part. A part is a separate score: later changes to the
  full score do not reach it, so export it again. In parts, empty measures are joined in
  one rest; the **Score** tab has the same option for any score.
- **Open…** also reads MusicXML: `.musicxml`, `.xml` and `.mxl`. The status line says
  what had to be left out, such as pedal signs. MuseScore is the reference for the
  exchange.
- **Open…** reads MIDI files too: see below.
- **Print…** uses the print dialog of the browser.

## MIDI

**Files.** Open or drop a `.mid` file. A window asks how to read it: the tracks to use, their
names and staves, the key signature, the shortest note, and whether to look for triplets.
A piano can be divided between two hands, or take its left hand from the next track.
Mezzoforte does not guess the rhythm of a free performance: the notes go to the nearest point of
the grid, and the window says how many were far from it.

**Keyboard.** Connect it, then press the button with the keys, beside **Write**. Chrome asks
for permission the first time. In Write, choose the duration on screen or with the digits
and play: the key gives the note, keys held together make a chord, the sustain pedal writes a
rest. How long you hold a key does not matter. While a key is held, the others you press
join its chord: release it before the next note of a melody. The names of black keys follow the key signature; **Q** changes
them. Channel 10, the one of drum pads, is ignored.
