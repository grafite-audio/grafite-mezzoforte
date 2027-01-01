# What changed in Mezzoforte

Public versions only. Until 1.0, anything may still change; scores written with an older version always open.

## 0.22.0, not published yet

- **Several scores** open at once, each in its tab, with its own undo, selection, zoom and file.
- Open and drop take several files together. **File** has Duplicate and Close.
- A safety copy for every score that is not saved, not only for the last one.

## 0.21.0, 1 January 2027

- **Right click:** a menu for notes, measures, signs, texts and the page, with the keys of each command.
- **Measures:** choose several with Shift and a click; copy and cut them in all staves, with clefs,
  key, time and repeats; paste them over others or, with Ctrl/Cmd+Shift+V, between others.
- Measures can be copied from one score to another.
- **Changed:** a click beside the notes now chooses a measure in all staves. **Staves** in the
  Selection tab goes back to one staff.

## 0.19.0, 31 December 2026

- A folder ready for a web server, with [instructions](docs/guides/web-server.md) for Apache.
- The help has links to the user guide and to the source.

## 0.18.0, 31 December 2026

The first public version, to try and to comment on.

- **Writing:** notes with the computer keyboard, the mouse or a MIDI keyboard; two voices on each staff,
  chords, tuplets, grace notes, ties.
- **Signs:** slurs, dynamics, hairpins, articulations, ornaments, fingering, lyrics, chord symbols, tempo marks.
- **Form:** changes of time, key and clef, repeats, endings, breaks chosen over the whole piece.
- **Scores:** templates, instruments added or removed at any time, parts, titles, free text, layers.
- **Files:** opens and writes MusicXML, opens MIDI files, writes PDF, SVG and PNG, prints to size.
- **Reading:** whole pages in full screen, turned with a key, a click or a pedal.
- **Installing:** pip or pipx, from GitHub. See the [README](README.md#quick-start) and the
  [user guide](docs/guides/user-guide.md).

Known limits:

- It does not play or record music: that will come with the GRAFITE audio engine.
- Tried in Chrome, on macOS and Linux. Firefox and Windows have not been tried yet.
- Voices after the second are kept in the file but not drawn.
- Transposing instruments show the notes as they are written.
- MIDI files lose loudness, pedal and lyrics, and free performances are not transcribed.
