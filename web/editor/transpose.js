// Transposition by an interval, with its written name: up a minor third is two
// steps and three semitones. No browser access.
import {compare} from "../model/fraction.js";
import {clefFinder, diatonic, fromDiatonic, measureContexts, soundsOf} from "../model/music.js";
import {checkChords, checkRange, eventsAt, notesOf, tracksOf, withTied} from "./notes.js";

// [name, steps, semitones]
export const INTERVALS = [
  ["Chromatic semitone", 0, 1], ["Minor second", 1, 1], ["Major second", 1, 2], ["Minor third", 2, 3], ["Major third", 2, 4],
  ["Perfect fourth", 3, 5], ["Augmented fourth", 3, 6], ["Diminished fifth", 4, 6], ["Perfect fifth", 4, 7], ["Minor sixth", 5, 8],
  ["Major sixth", 5, 9], ["Minor seventh", 6, 10], ["Major seventh", 6, 11], ["Octave", 7, 12]];
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const semitoneOf = number => Math.floor(number / 7) * 12 + NATURAL[((number % 7) + 7) % 7];

// Moves a pitch by an interval {steps, semitones}. When it would need more
// than `most` sharps or flats it takes the name of a neighbouring step.
function shifted(pitch, {steps, semitones}, most) {
  let number = diatonic(pitch) + steps;
  const sound = semitoneOf(diatonic(pitch)) + pitch.alter + semitones;
  while (Math.abs(sound - semitoneOf(number)) > most) number += Math.sign(sound - semitoneOf(number));
  return {...fromDiatonic(number), alter: sound - semitoneOf(number)};
}
export function transposePitch(pitch, interval) {
  const result = shifted(pitch, interval, 2);
  checkRange(diatonic(result));
  return result;
}

// Chord symbols: the root and the bass move, the rest of the text stays.
export function transposeChord(text, interval) {
  return text.replace(/(^|\/)([A-G])(##|#|bb|b|♯|♭)?/g, (_, before, step, sign = "") => {
    const alter = {"##": 2, "#": 1, "♯": 1, b: -1, "♭": -1, bb: -2}[sign] ?? 0;
    const root = shifted({step, alter, octave: 4}, interval, 1);
    return before + root.step + (["b", "", "#"][root.alter + 1]);
  });
}

// How many sharps an interval adds to a key.
const fifths = ({steps, semitones}) => semitones * 7 - steps * 12;
// The interval to use in a key: the same sound under another name where the
// new key would have more than seven sharps or flats.
function intervalFor(key, interval) {
  const next = key + fifths(interval);
  return next > 7 ? {...interval, steps: interval.steps + 1} : next < -7 ? {...interval, steps: interval.steps - 1} : interval;
}

// Whether a chosen event sounds at the moment of a mark, on its staff.
const covers = (document, context, {staff, onset}, chosen) => tracksOf(document).filter(track => track.staff === staff).some(track =>
  eventsAt(document, context, track).some(item => chosen.has(item.event.id) && compare(item.onset, onset) <= 0 && compare(onset, item.end) < 0));

// Transposes notes, or the whole piece when `ids` is null. `keys` also changes
// the key signatures of the piece. Chord symbols follow whole events.
export function transpose(document, ids, {steps, semitones}, {keys = false} = {}) {
  const contexts = new Map(measureContexts(document).map(context => [context.id, context]));
  const clefs = clefFinder(document), pitched = ({measure, staff}) => clefs.at(measure, staff) !== "percussion";
  const interval = {steps, semitones};
  const change = keys && ids === null;
  const inMeasure = id => change ? intervalFor(contexts.get(id).key, interval) : interval;

  const events = document.voices.flatMap(voice => voice.events), wanted = ids && new Set(ids);
  // Grace notes follow the note they belong to.
  const all = events.filter(event => !ids || wanted.has(event.id)).flatMap(event => soundsOf(event).map(sound => sound.id)).concat(ids ?? []);
  const found = notesOf(document, withTied(document, all)).filter(({voice}) => pitched(voice));
  // Tied notes keep the same name, also where the key changes between them.
  const intervals = new Map(found.map(({note, voice}) => [note.id, inMeasure(voice.measure)]));
  const before = new Map(document.spans.filter(span => span.type === "tie").map(span => [span.to, span.from]));
  const first = id => { const seen = new Set(); while (before.has(id) && !seen.has(id)) { seen.add(id); id = before.get(id); } return id; };
  const operations = found.map(({note, path}) =>
    ({op: "set", path, value: {...note, ...transposePitch(note, intervals.get(first(note.id)) ?? intervals.get(note.id))}}));

  const chosen = new Set(found.filter(({event}) => event.notes.every(note => intervals.has(note.id))).map(({event}) => event.id));
  for (const mark of document.marks ?? []) {
    if (mark.type !== "chord" || !pitched(mark)) continue;
    if (ids !== null && !covers(document, contexts.get(mark.measure), mark, chosen)) continue;
    const text = transposeChord(mark.text, inMeasure(mark.measure));
    if (text !== mark.text) operations.push({op: "set", path: ["marks", "#" + mark.id, "text"], value: text});
  }
  if (change) for (const {id, measure, index, key} of contexts.values()) {
    const next = key + fifths(intervalFor(key, interval));
    if ((index === 0 || measure.key !== undefined) && next !== key) operations.push({op: "set", path: ["measures", "#" + id, "key"], value: next});
  }
  return checkChords(document, operations);
}
