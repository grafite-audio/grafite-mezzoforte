// Musical facts that both the layout and the editor need: pitches, keys,
// measure lengths and the time of each event.
import {add, compare, fraction, notated, subtract} from "./fraction.js";
import {soundingDuration} from "./document.js";

const STEPS = "CDEFGAB";
const SHARPS = "FCGDAEB", FLATS = "BEADGCF";
// The note on the bottom line of each clef, as a diatonic number.
const BOTTOM_LINE = {G2: 30, F4: 18, C3: 24, C4: 22, percussion: 30};

// Diatonic numbers count white keys: C4, middle C, is 28.
export const diatonic = ({step, octave}) => octave * 7 + STEPS.indexOf(step);
export const fromDiatonic = number => ({step: STEPS[((number % 7) + 7) % 7], octave: Math.floor(number / 7)});

// Staff positions count lines and spaces from the bottom line (0) to the top (8).
export const staffPosition = (note, clef) => diatonic(note) - BOTTOM_LINE[clef];
export const noteAtPosition = (position, clef) => fromDiatonic(position + BOTTOM_LINE[clef]);

export function keyAlter(key, step) {
  if (key > 0) return SHARPS.indexOf(step) < key ? 1 : 0;
  return FLATS.indexOf(step) < -key ? -1 : 0;
}

export const timeLength = ([beats, unit]) => fraction(beats, unit);

// One entry per measure, with the time and key that hold there. `number` is
// what a reader counts: a pickup measure is 0.
export function measureContexts(document) {
  let time = null, key = 0;
  const pickup = document.measures[0]?.length !== undefined;
  return document.measures.map((measure, index) => {
    const previousKey = key;
    time = measure.time ?? time;
    key = measure.key ?? key;
    return {measure, id: measure.id, index, number: index + (pickup ? 0 : 1), time, key, previousKey,
      length: measure.length ?? timeLength(time)};
  });
}

export const staffList = document => document.parts.flatMap(part => part.staves.map(staff => ({...staff, part})));

// A function that finds a voice by measure, staff and number.
export function voiceFinder(document) {
  const voices = new Map(document.voices.map(voice => [`${voice.measure} ${voice.staff} ${voice.voice}`, voice]));
  return (measure, staff, number = 1) => voices.get(`${measure} ${staff} ${number}`) ?? null;
}

// Gives each event its start and length. A whole-measure rest lasts `length`.
export function timeline(events, length) {
  let onset = [0, 1];
  return events.map(event => {
    const duration = soundingDuration(event) ?? length;
    const item = {event, onset, duration, end: add(onset, duration)};
    onset = item.end;
    return item;
  });
}

// Joins the events of each tuplet, so that both read as units of time:
// [{onset, end, items, tuplet}], where `tuplet` is null for a single event.
export function timeUnits(items) {
  const units = [];
  for (const item of items) {
    const {tuplet = null} = item.event;
    const last = units.at(-1);
    if (tuplet && last?.tuplet === tuplet) { last.items.push(item); last.end = item.end; }
    else units.push({tuplet, ratio: item.event.ratio, onset: item.onset, end: item.end, items: [item]});
  }
  return units;
}

export const contentEnd = items => items.at(-1)?.end ?? [0, 1];

// Rests that fill a stretch of a measure, each on a multiple of its own
// length. Values above a quarter appear only where the beat allows them.
export function restDurations(start, end, time) {
  const values = [];
  const [beats, unit] = time;
  const compound = unit >= 8 && beats % 3 === 0;
  const largest = compound || beats % 2 ? [1, 4] : [1, 2];
  while (compare(start, end) < 0) {
    const room = subtract(end, start);
    let value = largest;
    while (compare(value, room) > 0 || (start[0] * value[1]) % (start[1] * value[0]) !== 0) {
      value = fraction(value[0], value[1] * 2);
      if (value[1] > 256) return null;   // inside a tuplet: plain rests cannot fill it
    }
    values.push(value);
    start = add(start, value);
  }
  return values;
}

// Splits a length into notes that can be written, the longest first.
export function noteDurations(length) {
  if (notated(length)) return [length];
  const values = [];
  while (length[0] > 0) {
    let found = null;
    for (let base = [2, 1]; !found; base = fraction(base[0], base[1] * 2)) {
      if (base[1] > 256) return null;
      for (const value of [fraction(base[0] * 3, base[1] * 2), base])
        if (!found && compare(value, length) <= 0) found = value;
    }
    values.push(found);
    length = subtract(length, found);
  }
  return values;
}

// The alteration a new note gets at a point of a measure when nothing is
// said: the last accidental on that line, else the key.
export function impliedAlter(items, onset, key, step, octave) {
  let alter = keyAlter(key, step);
  for (const {event, onset: at} of items)
    if (compare(at, onset) < 0)
      for (const note of event.notes ?? [])
        if (note.step === step && note.octave === octave) ({alter} = note);
  return alter;
}
