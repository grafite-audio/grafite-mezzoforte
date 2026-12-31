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

// Documents never change, so what follows from one is worked out once. The
// editor asks for these facts many times for each key.
function remembered(make) {
  const known = new WeakMap();
  return document => {
    let result = known.get(document);
    if (result === undefined) known.set(document, result = make(document));
    return result;
  };
}

// One entry per measure, with the time and key that hold there. `number` is
// what a reader counts: a pickup measure is 0.
export const measureContexts = remembered(document => {
  let time = null, key = 0;
  const pickup = document.measures[0]?.length !== undefined;
  return document.measures.map((measure, index) => {
    const previousKey = key;
    time = measure.time ?? time;
    key = measure.key ?? key;
    return {measure, id: measure.id, index, number: index + (pickup ? 0 : 1), time, key, previousKey,
      length: measure.length ?? timeLength(time)};
  });
});

export const staffList = remembered(document => document.parts.flatMap(part => part.staves.map(staff => ({...staff, part}))));

// The clefs of a score. `at` gives the clef that holds at a moment, `changes`
// the ones that begin inside a measure or at its start. A change to the clef
// that already holds is not one. A null measure means the end of the piece.
export const clefFinder = remembered(document => {
  const order = new Map(document.measures.map(({id}, i) => [id, i]));
  const staves = new Map(staffList(document).map(({id, clef}) => [id, {clef, changes: []}]));
  const sorted = [...document.clefs ?? []].map(change => ({...change, index: order.get(change.measure)}))
    .sort((a, b) => a.index - b.index || compare(a.onset, b.onset));
  for (const {index, staff, onset, clef} of sorted) staves.get(staff)?.changes.push({index, onset, clef});
  const before = (staff, test) => { const {clef, changes} = staves.get(staff); return changes.findLast(test)?.clef ?? clef; };
  return {
    at(measure, staff, onset = [0, 1]) {
      const index = measure === null ? Infinity : order.get(measure);
      return before(staff, change => change.index < index || (change.index === index && compare(change.onset, onset) <= 0));
    },
    changes(measure, staff) {
      const index = order.get(measure);
      return staves.get(staff).changes.filter(change => change.index === index && change.clef !==
        before(staff, other => other.index < index || (other.index === index && compare(other.onset, change.onset) < 0)))
        .map(({onset, clef}) => ({onset, clef}));
    },
  };
});

// A function that finds a voice by measure, staff and number.
export const voiceFinder = remembered(document => {
  const voices = new Map(document.voices.map(voice => [`${voice.measure} ${voice.staff} ${voice.voice}`, voice]));
  return (measure, staff, number = 1) => voices.get(`${measure} ${staff} ${number}`) ?? null;
});

// An event and its grace notes, in the order in which they sound, and the ids
// of them all and of their notes.
export const soundsOf = event => [...event.grace ?? [], event, ...event.after ?? []];
export const namesIn = event => soundsOf(event).flatMap(({id, notes = []}) => [id, ...notes.map(note => note.id)]);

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
      for (const note of soundsOf(event).flatMap(({notes = []}) => notes))
        if (note.step === step && note.octave === octave) ({alter} = note);
  return alter;
}

// Writes a key of the keyboard, 60 for middle C, with the name that suits a
// key signature. Names stand on the circle of fifths, F at -1 and C at 0; the
// twelve around the key are used, a little higher in minor for its raised steps.
export function spell(pitch, key = 0, minor = false) {
  const lowest = key - (minor ? 2 : 3);
  const fifths = lowest + ((((pitch * 7 - lowest) % 12) + 12) % 12);
  const step = "FCGDAEB"[(((fifths + 1) % 7) + 7) % 7], alter = Math.floor((fifths + 1) / 7);
  return {step, alter, octave: Math.round((pitch - alter - [0, 2, 4, 5, 7, 9, 11][STEPS.indexOf(step)]) / 12) - 1};
}
// The names of a chord, from the lowest note: two notes on the same line, such as
// C and C sharp, become C and D flat.
export function spellChord(pitches, key = 0, minor = false) {
  const names = [...pitches].sort((a, b) => a - b).map(pitch => {
    const usual = spell(pitch, key, minor), others = [1, -1].map(side => fromDiatonic(diatonic(usual) + side)).map(near => ({...near, alter: pitch - keyNumber(near)}));
    return [usual, ...others.filter(({alter}) => Math.abs(alter) <= 1)];
  });
  const choose = (i, below) => {
    if (i === names.length) return [];
    for (const name of names[i]) {
      const above = diatonic(name) > below && choose(i + 1, diatonic(name));
      if (above) return [name, ...above];
    }
    return null;
  };
  // A cluster may have no such names.
  return choose(0, -Infinity) ?? names.map(([usual]) => usual);
}
const keyNumber = ({step, octave}) => 12 * (octave + 1) + [0, 2, 4, 5, 7, 9, 11][STEPS.indexOf(step)];
