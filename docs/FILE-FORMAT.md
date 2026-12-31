# The `.mezzo` file format, version 3

A `.mezzo` file is UTF-8 JSON. `web/model/document.js` validates it;
`web/samples` has examples. Unknown fields are kept.

```json
{
  "format": "grafite.mezzoforte",
  "version": 3,
  "page": {
    "width": 210, "height": 297,
    "margins": {"top": 15, "right": 15, "bottom": 15, "left": 15},
    "blankPages": 1
  },
  "style": {"staffHeight": 7, "staffDistance": 9, "systemDistance": 11, "headerGap": 8},
  "layers": [{"id": "background", "visible": true, "locked": false, "export": true}],
  "freeItems": [],
  "parts": [{"id": "p1", "name": "Flute", "staves": [{"id": "s1", "clef": "G2"}]}],
  "measures": [{"id": "m1", "time": [4, 4], "key": 1}],
  "voices": [
    {"id": "v1", "measure": "m1", "staff": "s1", "voice": 1, "events": [
      {"id": "e1", "dur": [1, 4], "notes": [{"id": "n1", "step": "C", "alter": 0, "octave": 5}]},
      {"id": "e2", "dur": [1, 4], "rest": true},
      {"id": "e3", "dur": [1, 2], "notes": [{"id": "n2", "step": "F", "alter": 1, "octave": 5}]}
    ]}
  ],
  "spans": [{"id": "x1", "type": "slur", "from": "e1", "to": "e3"}]
}
```

`layers` is shortened here: a real file lists all five system layers.

## General rules

- Every member of a list of objects, except lyrics, has an `id`, unique in the document. Ids
  start with a letter and use letters, digits, `_` and `-`, up to 64 characters.
- Lengths are in millimetres and font sizes in points.
- Fractions are `[numerator, denominator]`, reduced, with a positive
  denominator.

## Fields

### `page` and `style`

| Field | Meaning |
| --- | --- |
| `page.width`, `page.height` | 50 to 2000 mm, orientation already applied |
| `page.margins` | Must leave at least 20 × 20 mm |
| `page.blankPages` | Pages when there are no measures |
| `page.blankStaves` | Optional: `false` leaves those pages white instead of filling them with empty systems |
| `style.staffHeight` | Height of a five-line staff |
| `style.staffDistance` | Gap between the staves of a system |
| `style.systemDistance` | Minimum gap between systems |
| `style.headerGap` | Gap between the title block and the first system |
| `style.multiRests` | Optional: `true` draws neighbouring empty measures as one rest with a number |
| `style.partNames` | Optional: `none` (default), `first` (on the first system) or `all` (on every system, short names after the first) |

### `layers`

In drawing order, from the bottom. `background`, `staves`, `music`,
`annotations` and `text` must be present, and the three music layers must keep
that order. `visible` concerns the screen, `export` the output, `locked` editing. Other
layers belong to the user and may have a `name`; they can only hold free items.

### `freeItems`

| Field | Values |
| --- | --- |
| `type` | `text` |
| `role` | `title`, `subtitle`, `composer`, `lyricist`, `copyright`, `free` |
| `text` | Content; `\n` starts a new line |
| `layer` | Any layer except the three music layers |
| `page` | A page number, `"all"` or `"all-but-first"` |
| `anchor.h` | `margin-left`, `center` (between the margins), `margin-right`; also sets the alignment |
| `anchor.v` | `margin-top` (top of the text), `margin-bottom` (bottom of the text) |
| `anchor.dx`, `anchor.dy` | Offset; positive is right and down |
| `font` | `size`, optional `bold` and `italic` |

### `parts` and `measures`

A part has one or more staves; two or more get a brace. `name` and the optional
`shortName` can be printed beside the staves. Clefs are `G2`, `F4`,
`C3`, `C4` and `percussion`.

Measures are shared by all parts. `time` is `[beats, unit]` and `key` counts
sharps (positive) or flats (negative), from -7 to 7. Both hold until the next
change, and the first measure must have a `time`.

| Optional field | Meaning |
| --- | --- |
| `length` | Real length as a fraction, for a pickup or another irregular measure |
| `barline` | `single`, `double` or `final`, after the measure. Without it, the last measure of the piece gets `final` and the others `single` |
| `repeatStart` | `true` where a repeated section starts |
| `repeatEnd` | How often the section that ends here is played, 2 or more. It replaces the `barline` |
| `ending` | Numbers of a first or second ending, such as `[1]` or `[1, 2]`. Neighbouring measures with the same numbers share one bracket |
| `break` | `system` or `page`: what starts after this measure |

If the first measure has a `length`, it counts as measure 0.

### `clefs`

Optional list of clef changes: `measure`, `staff`, `onset` (a fraction counted from
the start of the measure) and `clef`. Each holds up to the next one. The clef of the
staff itself holds from the beginning.

### `groups`

Optional brackets around neighbouring parts: `from` and `to` name the first and
last part, and `barlines` tells whether barlines run through the whole group.

### `voices`

One entry holds the events of one voice in one measure and staff. Events follow
each other without gaps. The format allows voices 1 to 4; Mezzoforte writes and
draws the first two.

| Field | Meaning |
| --- | --- |
| `dur` | Written duration as a fraction of a whole note, dots included: `[3, 8]` is a dotted quarter |
| `ratio` | Optional tuplet ratio. A triplet eighth is `dur` `[1, 8]`, `ratio` `[2, 3]`, and lasts exactly 1/12 |
| `tuplet` | Name shared by the events of one tuplet, which must follow each other and have the same `ratio` |
| `count` | Number printed on the tuplet. Without it, the second number of the ratio |
| `notes` | One note, or several for a chord. `step` A to G, `alter` -2 to 2, `octave` with C4 as middle C |
| `articulations` | Any of `staccato`, `tenuto`, `accent`, `marcato`, `trill`, `short-trill`, `mordent`, `turn`, `inverted-turn`, `fermata`, each once. A `mordent` goes to the note below and has a stroke, a `short-trill` goes to the note above |
| `trillLine` | `true` for a wavy line to the end of the note |
| `tremolo` | 1 to 4 strokes on the stem |
| `grace`, `after` | Lists of grace notes before and after the notes, in the order in which they sound. Each has `id`, `dur`, `notes` and optionally `slash`. They take no time of the measure. Rests have none |
| `lyrics` | List of syllables: `verse` from 1 to 20, `text`, and optionally `hyphen` (the word goes on) or `extend` (the syllable is held). Members have no `id` |
| `notes[].fingering` | Up to 5 characters |
| `hidden` | `true` for a rest that is not drawn and takes no space |
| `rest` | `true`, or `"measure"` for a whole-measure rest without `dur` |

### `spans`

`tie` or `slur`, from one event or note to another; grace notes count too. A
tie joins two notes, by their own ids, of the same pitch; a tied chord has one tie
for each note. Slurs may have a `side`, `up` or `down`, instead of the automatic one.
Slurs may have an `offset`.

### `marks`

Optional list of signs that stand at a moment of a staff: `measure`, `staff` and
`onset`, a fraction counted from the start of the measure. They stay where they
are when notes change.

| `type` | Content |
| --- | --- |
| `dynamic` | `text` with the letters p, m, f, s, r and z |
| `direction` | `text`, such as `dolce` |
| `chord` | `text`, such as `Bb7` or `F#m/A` |
| `tempo` | `text`, or `beat` (a duration) with `bpm`, or all three |
| `crescendo`, `diminuendo` | `until`: the moment where the hairpin ends, with its own `measure` and `onset`. An end at a barline belongs to the measure before it |

`offset`, with `dx` and `dy` in staff spaces, moves a mark or a span away from its
automatic place. Positive is right and down.

## Versions

Version 2 added repeats, endings, clef changes and breaks. Files of version 1 are
read as they are and saved as version 2.

Version 3 made hairpins marks with a start and an end in time, and added grace notes,
ornaments, tremolos and joined rests. A hairpin of an older file goes from the start
of its first event to the end of its second one.

A change that older code would misread raises `version` and adds a migration in
`web/model/document.js`. Files from a newer version are refused with a clear
message.
