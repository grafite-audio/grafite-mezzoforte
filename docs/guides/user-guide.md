# Mezzoforte user guide

How to write, change and print a score. To install and start the program, see the
[README](../../README.md#quick-start). In the editor, **?** opens a help with every key and a search.

1. [The window](#the-window)
2. [Your first score](#your-first-score)
3. [Notes](#notes)
4. [Signs, lyrics and chords](#signs-lyrics-and-chords)
5. [Measures, clefs and repeats](#measures-clefs-and-repeats)
6. [Instruments](#instruments)
7. [Copy, move and transpose](#copy-move-and-transpose)
8. [Texts and page](#texts-and-page)
9. [Several scores](#several-scores)
10. [Save, export and print](#save-export-and-print)
11. [MIDI](#midi)
12. [Play from the screen](#play-from-the-screen)
13. [If something is not as you expect](#if-something-is-not-as-you-expect)

On a Mac, **Ctrl** in this guide is the **Cmd** key, and **Alt** is **Option**.

## The window

<img src="../images/guide/window.png" alt="The window of Mezzoforte, with six numbered parts" width="900">

1. **Palettes**: what you can write. From the top: notes, signs, text, measures. Click the open
   one again to close it.
2. **Select** and **Write**, the two modes. **Esc** goes to Select, **N** to Write.
3. The **open palette**, here the one of the notes.
4. The **page**, as it will be printed.
5. **Tabs**: what you can change. The selection, the score with its instruments, the page, the layers.
6. The **status line** tells what is selected, and why something was not possible.

In the top bar, beside **Write**, is the button of the [MIDI keyboard](#midi). The buttons to play and
record do nothing yet. **View** shows or hides the panels, arranges the pages one under the other, side
by side or two at a time, and changes the zoom. With two or more [scores open](#several-scores), their
tabs are in a row under the top bar. A [right click](#copy-move-and-transpose) shows what you can do with
what is under the pointer.

## Your first score

Eleven notes, with words, chords, a slur and a dynamic.

### 1. A new score

Mezzoforte starts with the window for a new score; **File > New…** opens it again. Choose **Melody**,
write the title *Au clair de la lune* and the composer *French song*, choose **G major** and **4**
measures, then **Create**.

<img src="../images/guide/new-score.png" alt="The window for a new score, with the Melody template chosen" width="620">

### 2. The notes

Press **N** to write. A blue line shows where the next note goes. Then press, one after the other:

| Keys | What they write |
| --- | --- |
| **5** **G** **G** **G** **A** | **5** is a quarter: four quarters |
| **6** **B** **A** | **6** is a half: two halves |
| **5** **G** **B** **A** **A** | Four quarters again |
| **7** **G** | **7** is a whole note |

<img src="../images/guide/writing.png" alt="The first four notes, with the insertion point at the second measure" width="900">

Barlines, stems and spaces take care of themselves. A wrong note? **Backspace** takes it back, **↑** and
**↓** move it. Press **Esc** when you have finished.

### 3. The words

Click the first note and press **L**. Type `Au clair de la lu-ne, mon a-mi Pier-rot`: Space goes to
the next note, and a hyphen divides a word. **Enter** ends.

<img src="../images/guide/lyrics.png" alt="The words under the notes, with the last syllable being written" width="620">

### 4. The chords

Click the first note, press **H**, type `G` and press **Enter**. In the same way, write `D7` over the
half note A, `G` at the start of the third measure, `D7` over its first A, and `G` over the last note.

### 5. A slur and a dynamic

Click the first note, then the fourth one with **Shift**, and press **S**: a slur joins them. Now click the
first note alone, open the palette of signs, the second from the top, and choose ***p***.

<img src="../images/guide/first-score.png" alt="The finished score, with words, chords, a slur and a dynamic" width="900">

### 6. Save and print

**Ctrl+S** saves. **File > Export…** makes a PDF to print or to send. That is all: the rest of this guide is for when you
need it.

## Notes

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
notes to change its time, key, clef or barline in the [Measures palette](#measures-clefs-and-repeats).

<img src="../images/guide/voices.png" alt="Two voices on one staff, with chords and ties" width="620">

Grace notes: select a note and press **/**. **↑** and **↓** give the grace note its pitch, the digits its duration,
and **/** adds another after it.

## Signs, lyrics and chords

Select one or more notes, then use the Signs and Text palettes or
these keys:

- **S** draws a slur from the first selected note to the last. While writing, it
  starts a slur at the last note and, pressed again, ends it there.
- **Shift** with **S**, **N**, **V** or **O** adds staccato, tenuto, accent or marcato,
  with **T** a trill. The Signs palette has the other ornaments, trill lines and tremolos.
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

## Measures, clefs and repeats

Click a measure beside its notes, or select notes in it. The Measures palette then has:

- **Time signature**: the music flows into the new measures, up to the next
  signature. If a tuplet would be cut, the notes stay in their measures.
- **Clef from here on**: changes the clef from the selected note, or from the start
  of the measure.
- **Repeat starts here** and **Repeat ends here**, with how often it is played.
- **Ending**: `1`, `1, 2` or `1-3`. Select notes in all its measures first.
- **After this measure**: a new system or a new page.

To work on **several measures**, click the first one beside its notes, then the last one with
**Shift**; **←** and **→** choose the next one, and with **Shift** they choose more. Then:

- **Ctrl+C** copies them in all staves, with clefs, key, time, repeats and signs.
- **Ctrl+X** cuts them: the piece gets shorter. **Delete** only empties them.
- **Ctrl+V** puts the copied ones over what is there.
- **Ctrl+Shift+V** inserts them before the chosen measure, and the rest moves on. The buttons
  **Copied before** and **Copied after** in the Selection tab do the same.

In scores with more staves, **Staves** in the Selection tab says whether all of them count or
only the one you clicked. Between different scores, copied staves go from the one you clicked
down; the others get rests.

<img src="../images/guide/menu.png" alt="Three measures chosen in both staves, and the menu of the right button" width="900">

<img src="../images/guide/measures.png" alt="The palette of the measures, for measure 2" width="900">

## Instruments

The **Score** tab lists them from the top, with their names and short names. You can add
one, move it with **↑** and **↓**, or remove it with its music, at any time: a new
instrument goes to its usual place and rests until you write in it. **[** joins an
instrument with the next one with a bracket. All notes are the written ones: transposing
instruments are not transposed for you.

<img src="../images/guide/instruments.png" alt="A string quartet and the list of its instruments in the Score tab" width="900">

## Copy, move and transpose

A **right click** on a note, a sign, a text or a measure shows what you can do there, with the
keys that do the same; on a Mac, **Ctrl** and a click too. If nothing is selected under the
pointer, it is selected first. The first time you paste from this menu, the browser asks whether
Mezzoforte may read the clipboard. If you say no, the menu pastes only what you copied in the same
window; the keys always work.

- **Ctrl+C**, **X** and **V** copy, cut and paste notes with their signs, also
  from one score to another. Pasted notes go to the insertion point, to the first selected note
  or to the measure you clicked, and replace what is there. For whole
  measures, see [Measures, clefs and repeats](#measures-clefs-and-repeats).
- **V** moves the selected notes to the other voice, **Alt+↑** and **Alt+↓** to the
  staff above or below. They go where there are rests, or join notes of the same
  length. Otherwise nothing changes, and the status line says why.
- **Transpose…** moves the selected notes, from the **Selection** tab, or the whole piece
  from the **Score** tab, with its key
  signatures, by an interval. Chord symbols follow.

## Texts and page

- The **Text** palette adds a title, a subtitle, the authors, a copyright line and free text. **T** in Select
  mode places a free text. Double click a text to change it, and drag it to move it.
- The **Page** tab has the size, the direction and the margins. The **Score** tab has the height of the staves: smaller
  staves put more music on a page.
- **Layers** show, hide and lock kinds of things, such as all texts. Each layer can stay out of the
  print.

## Several scores

**New…** and **Open…** put each score beside the others, in a tab under the top bar. The row of
tabs is there only with two scores or more.

<img src="../images/guide/scores.png" alt="Three scores open; the dot marks the one that is not saved" width="900">

- Click a tab, or press **Alt+Page Down** and **Alt+Page Up**, to go from one to the other. Each
  score keeps its undo, its selection, its zoom and its place.
- A dot marks a score that is not saved. The cross closes it, and asks first if it has to.
- A right click on a tab saves, duplicates or closes it. **Duplicate** and **Close** are in the
  **File** menu too.
- **Open…** and dropping files on the window take several files at once.
- Notes and whole measures can be copied from one score to the other.

## Save, export and print

- **Save** writes to the file you opened, in Chrome and the browsers based on it.
  The first time it asks where. **Save as…**, or Ctrl+Shift+S, asks again.
  Firefox downloads a new copy each time.
- **Export…** writes PDF, SVG, PNG, MusicXML or a Mezzoforte file, of the full score,
  of one part or of every part. A part is a separate score: later changes to the
  full score do not reach it, so export it again. In parts, empty measures are joined in
  one rest; the **Score** tab has the same option for any score.
- **Open…** also reads MusicXML: `.musicxml`, `.xml` and `.mxl`. The status line says
  what had to be left out, such as pedal signs. MuseScore is the reference for the
  exchange.
- **Open…** reads [MIDI files](#midi) too.
- **Print…** uses the print dialog of the browser.

## MIDI

<img src="../images/midi.png" alt="The window that opens a MIDI file" width="900">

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

## Play from the screen

The button with the four corners shows whole pages in full screen, two if there is room. Turn them with a
click, the arrows, Space, or a pedal that sends these keys. A click on the left third goes back.
**Esc** leaves.

## If something is not as you expect

| What you see | Why, and what to do |
| --- | --- |
| The browser says that it cannot connect | The program is not running. Start `grafite-mezzoforte` again: an open page keeps your score, so do not close it |
| "Mezzoforte is open in another tab of the browser" | Only one of them can keep safety copies. Work in one, with a tab of Mezzoforte for each score |
| After a crash, scores come back by themselves | They are the safety copies of what was not saved. Save them where you want |
| "Measure 3 is too full", or incomplete | It holds more or less than its time signature. Take something away, or change its length in the Measures palette |
| The keys do nothing | You may be typing in a field, or in Select with nothing selected. Click the page and press **N** |
| The MIDI keyboard is not found | Close other programs that use it, connect it again, and check that Chrome allows MIDI for this page |
| Two notes of a melody become a chord | The first key was still down. Release it a little earlier |
| Something was left out of a file | The status line says what. The [roadmap](../ROADMAP.md) lists the limits |
