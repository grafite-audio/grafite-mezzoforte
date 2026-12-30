// Signs around the notes, as lists of operations. No browser access.
//
// Marks (dynamics, words, chord symbols, tempo) stand at a moment of a staff
// and stay there when notes change. Spans (slurs, hairpins) join two events
// and go away with them. Articulations, lyrics and fingering belong to notes.
import {nextId} from "../model/document.js";
import {compare} from "../model/fraction.js";
import {measureContexts, staffList, voiceFinder} from "../model/music.js";
import {eventIds, locate} from "./notes.js";

export const DYNAMICS = ["pp", "p", "mp", "mf", "f", "ff", "sfz", "fp"];
const tidy = value => Math.round(value * 100) / 100 || 0;
const marksOf = document => document.marks ?? [];
const eventPath = ({voice, event}, ...rest) => ["voices", "#" + voice.id, "events", "#" + event.id, ...rest];

// A mark, slur or hairpin: {kind, value, path}, or null. Ties are part of notes.
export function findSign(document, id) {
  const mark = marksOf(document).find(item => item.id === id);
  if (mark) return {kind: "mark", type: mark.type, value: mark, path: ["marks", "#" + id]};
  const span = document.spans.find(item => item.id === id && item.type !== "tie");
  return span ? {kind: "span", type: span.type, value: span, path: ["spans", "#" + id]} : null;
}
export const signIds = document => [...marksOf(document), ...document.spans.filter(span => span.type !== "tie")]
  .map(({id, type}) => ({id, layer: type === "slur" ? "music" : "annotations"}));

// The measure and staff a sign belongs to.
export function placeOfSign(document, id) {
  const sign = findSign(document, id);
  if (!sign) return null;
  if (sign.kind === "mark") return {measure: sign.value.measure, staff: sign.value.staff};
  const {voice} = locate(document, sign.value.from);
  return {measure: voice.measure, staff: voice.staff};
}

const setOrRemove = (document, path, value, present) => value !== null ? [{op: "set", path, value}] : present ? [{op: "remove", path}] : [];

// ---- On notes ----

// Adds an articulation, or removes it where all the events have it.
export function toggleArticulation(document, ids, name) {
  const found = eventIds(document, ids).map(id => locate(document, id)).filter(({event}) => event.notes || name === "fermata");
  if (!found.length) throw new Error("this sign needs a note");
  const all = found.every(({event}) => event.articulations?.includes(name));
  return found.flatMap(item => {
    const now = item.event.articulations ?? [];
    if (now.includes(name) !== all) return [];
    const next = all ? now.filter(other => other !== name) : [...now, name];
    return setOrRemove(document, eventPath(item, "articulations"), next.length ? next : null, true);
  });
}

// Fingering from the lowest note of a chord to the highest: "1 3 5".
export function setFingering(document, id, content) {
  const found = locate(document, id);
  const notes = found.note ? [found.note] : found.event.notes ?? [];
  const values = content.trim().split(/\s+/).filter(Boolean);
  if (values.length > notes.length) throw new Error(`write at most ${notes.length} finger number${notes.length === 1 ? "" : "s"}, separated by spaces`);
  return notes.flatMap((note, i) => (note.fingering ?? null) === (values[i] ?? null) ? []
    : setOrRemove(document, eventPath(found, "notes", "#" + note.id, "fingering"), values[i] ?? null, note.fingering !== undefined));
}
export function fingeringOf(document, id) {
  const {event, note} = locate(document, id);
  return (note ? [note] : event.notes ?? []).map(item => item.fingering).filter(Boolean).join(" ");
}

// Sets the syllable of a verse; null removes it. `after` is "hyphen" when the
// word goes on, "extend" when the syllable is held, or null.
export function setLyric(document, id, verse, content, after = null) {
  const found = locate(document, id);
  const {lyrics = []} = found.event;
  const others = lyrics.filter(lyric => lyric.verse !== verse);
  const next = content === null ? others
    : [...others, {verse, text: content, ...(after && {[after]: true})}].sort((a, b) => a.verse - b.verse);
  if (JSON.stringify(next) === JSON.stringify(lyrics)) return [];
  return setOrRemove(document, eventPath(found, "lyrics"), next.length ? next : null, lyrics.length > 0);
}
export const lyricOf = (document, id, verse) => locate(document, id).event.lyrics?.find(lyric => lyric.verse === verse) ?? null;

// The next (1) or previous (-1) event of the same voice that passes a test.
export function neighbour(document, id, step, test = () => true) {
  const {track, event} = locate(document, id);
  const find = voiceFinder(document);
  const events = document.measures.flatMap(measure => find(measure.id, track.staff, track.voice)?.events ?? []);
  let at = events.findIndex(item => item.id === event.id) + step;
  while (events[at] && !test(events[at])) at += step;
  return events[at]?.id ?? null;
}
// The next note that takes a syllable: a tied note only continues one.
export function nextSung(document, id, step) {
  const held = new Set(document.spans.filter(span => span.type === "tie").map(span => span.to));
  return neighbour(document, id, step, event => event.notes && !event.notes.every(note => held.has(note.id)));
}

// ---- Spans ----

// Joins the selected notes with a slur or a hairpin, one for each voice; a
// single note is joined to the next one. The same span again removes it.
export function toggleSpan(document, ids, type) {
  const tracks = new Map();
  const order = new Map(document.measures.map((measure, i) => [measure.id, i]));
  for (const id of eventIds(document, ids)) {
    const found = locate(document, id);
    if (!found.event.notes) continue;
    const key = `${found.track.staff} ${found.track.voice}`;
    if (!tracks.has(key)) tracks.set(key, []);
    tracks.get(key).push({id, measure: order.get(found.voice.measure), onset: found.onset});
  }
  let pairs = [...tracks.values()].map(list => {
    list.sort((a, b) => a.measure - b.measure || compare(a.onset, b.onset));
    return [list[0].id, list.length > 1 ? list.at(-1).id : neighbour(document, list[0].id, 1, event => event.notes)];
  }).filter(([, to]) => to);
  // One hairpin is enough for all the voices and staves that play together.
  if (type !== "slur") pairs = pairs.slice(0, 1);
  if (!pairs.length) throw new Error("select at least two notes, or a note with another one after it");
  const existing = pairs.map(([from, to]) => document.spans.find(span => span.type === type && span.from === from && span.to === to));
  if (existing.every(Boolean)) return existing.map(span => ({op: "remove", path: ["spans", "#" + span.id]}));
  let number = Number(nextId(document, "x").slice(1));
  return pairs.filter((_, i) => !existing[i]).map(([from, to]) =>
    ({op: "insert", path: ["spans"], value: {id: `x${number++}`, type, from, to}}));
}

export const setSide = (document, id, side) => {
  const {value, path} = findSign(document, id);
  return setOrRemove(document, [...path, "side"], side, value.side !== undefined);
};

// Moves one end of a slur or hairpin, "from" or "to", to the next (1) or
// previous (-1) note of its voice.
export function moveSpanEnd(document, id, end, step) {
  const {value, path} = findSign(document, id);
  const eventOf = name => locate(document, name).event.id;
  const next = neighbour(document, value[end], step, event => event.notes);
  if (!next) throw new Error("there are no more notes on that side");
  const from = end === "from" ? next : eventOf(value.from), to = end === "to" ? next : eventOf(value.to);
  if (from === to) throw new Error("a slur or hairpin needs two notes");
  if (document.spans.some(span => span.id !== id && span.type === value.type && span.from === from && span.to === to))
    throw new Error("these notes are already joined");
  return [{op: "set", path: [...path, end], value: next}];
}

// ---- Marks ----

function insertMark(document, mark) {
  const value = {id: nextId(document, "k"), ...mark};
  return document.marks ? [{op: "insert", path: ["marks"], value}] : [{op: "set", path: ["marks"], value: [value]}];
}
const markAt = (document, type, {measure, staff, onset}) => marksOf(document).find(mark =>
  mark.type === type && mark.measure === measure && mark.staff === staff && compare(mark.onset, onset) === 0);
const placeOf = (document, id) => {
  const {voice, onset} = locate(document, id);
  return {measure: voice.measure, staff: voice.staff, onset};
};

export const markOf = (document, type, id) => markAt(document, type, placeOf(document, id)) ?? null;

// Writes a mark at the moment of an event, in place of one of the same type.
// Without content the mark goes.
export function setMark(document, type, id, content) {
  const place = placeOf(document, id), old = markAt(document, type, place);
  if (!content) return old ? [{op: "remove", path: ["marks", "#" + old.id]}] : [];
  return old ? [{op: "set", path: ["marks", "#" + old.id, "text"], value: content}] : insertMark(document, {type, ...place, text: content});
}

export const setSignText = (document, id, content) => content
  ? [{op: "set", path: [...findSign(document, id).path, "text"], value: content}] : deleteSigns(document, [id]);

// The tempo mark at the start of a measure, above the first staff.
export function tempoOf(document, measure) {
  return markAt(document, "tempo", {measure, staff: staffList(document)[0].id, onset: [0, 1]}) ?? null;
}
// `change` holds text, beat or bpm; null clears one. A metronome mark needs
// both a beat and a number: the missing one takes a usual value.
export function setTempo(document, measure, change) {
  const old = tempoOf(document, measure);
  const next = {text: old?.text ?? null, beat: old?.beat ?? null, bpm: old?.bpm ?? null, ...change};
  if (change.beat === null || change.bpm === null) next.beat = next.bpm = null;
  else if (next.beat && !next.bpm) next.bpm = 100;
  else if (next.bpm && !next.beat) {
    const [beats, unit] = measureContexts(document).find(({id}) => id === measure).time;
    next.beat = unit === 8 && beats % 3 === 0 ? [3, 8] : [1, unit];
  }
  const fields = Object.fromEntries(Object.entries(next).filter(([, value]) => value));
  if (!Object.keys(fields).length) return old ? deleteSigns(document, [old.id]) : [];
  if (!old) return insertMark(document, {type: "tempo", measure, staff: staffList(document)[0].id, onset: [0, 1], ...fields});
  const {text: _, beat: __, bpm: ___, ...rest} = old;
  return [{op: "set", path: ["marks", "#" + old.id], value: {...rest, ...fields}}];
}

// ---- Any sign ----

export const deleteSigns = (document, ids) => ids.map(id => ({op: "remove", path: findSign(document, id).path}));

// Moves signs away from the place the layout gives them, in staff spaces.
export function moveSigns(document, ids, dx, dy) {
  return ids.flatMap(id => {
    const {value: {offset = {dx: 0, dy: 0}}} = findSign(document, id);
    return setOffset(document, id, {dx: offset.dx + dx, dy: offset.dy + dy});
  });
}
export function setOffset(document, id, {dx, dy}) {
  const {value, path} = findSign(document, id);
  const offset = {dx: tidy(dx), dy: tidy(dy)};
  if (value.offset?.dx === offset.dx && value.offset.dy === offset.dy) return [];
  return setOrRemove(document, [...path, "offset"], offset.dx || offset.dy ? offset : null, value.offset !== undefined);
}
