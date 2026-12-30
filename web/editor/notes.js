// Writing music, as lists of operations. No browser access.
//
// A track is one voice of a staff: {staff, voice}. A place adds the measure
// and the onset; measure null means a new measure at the end.
//
// A measure that has events is always full: writing a note replaces what was
// there for its duration, and what remains becomes rests. A voice without
// events in a measure simply rests: the first shows a whole-measure rest, the
// second shows nothing.
import {nextId} from "../model/document.js";
import {add, compare, fraction, multiply, notated, subtract} from "../model/fraction.js";
import {contentEnd, diatonic, fromDiatonic, impliedAlter, keyAlter, measureContexts, noteAtPosition, noteDurations,
  restDurations, staffList, timeline, timeUnits, voiceFinder} from "../model/music.js";
import {applyOperations} from "../model/operations.js";

const ZERO = [0, 1];
const LOWEST = diatonic({step: "A", octave: 0}), HIGHEST = diatonic({step: "C", octave: 8});

// Collects operations and applies them to a copy, so that later steps see
// the result of earlier ones.
export class Draft {
  operations = [];
  #ids = new Map();
  constructor(document) { this.document = document; }
  apply(...operations) {
    this.document = applyOperations(this.document, operations);
    this.operations.push(...operations);
  }
  newId(prefix) {
    const number = this.#ids.get(prefix) ?? Number(nextId(this.document, prefix).slice(prefix.length));
    this.#ids.set(prefix, number + 1);
    return prefix + number;
  }
}

export function checkRange(number) {
  if (number < LOWEST || number > HIGHEST) throw new Error("the note would leave the range of a piano");
}

export const contextOf = (document, id) => measureContexts(document).find(context => context.id === id);

const trackOf = ({staff, voice = 1}) => ({staff, voice});
const VOICES = [1, 2];
export const tracksOf = document => staffList(document).flatMap(({id}) => VOICES.map(voice => ({staff: id, voice})));

// Where an event is: its voice, measure and place in time. The id may also be
// that of a note of a chord; `note` is then the note.
export function locate(document, id) {
  for (const voice of document.voices)
    for (let index = 0; index < voice.events.length; index++) {
      const event = voice.events[index];
      const note = event.notes?.find(item => item.id === id) ?? null;
      if (event.id !== id && !note) continue;
      const context = contextOf(document, voice.measure);
      const items = timeline(voice.events, context.length);
      return {voice, track: trackOf(voice), context, items, index, note, ...items[index]};
    }
  return null;
}

// Event ids for a mix of event and note ids, without repetitions.
export const eventIds = (document, ids) =>
  [...new Set(ids.map(id => locate(document, id)?.event.id).filter(Boolean))];

// The events of a track in a measure. A silent one gives an empty list.
export const eventsAt = (document, context, {staff, voice = 1}) =>
  timeline(voiceFinder(document)(context.id, staff, voice)?.events ?? [], context.length);

export function fill(draft, start, end, time) {
  if (compare(start, end) >= 0) return [];
  const durations = restDurations(start, end, time);
  if (!durations) throw new Error("the measure has an unfinished tuplet");
  return durations.map(dur => ({id: draft.newId("e"), dur, rest: true}));
}

// Rests between two moments of a tuplet, in its own written values.
function fillTuplet(draft, unit, start, end) {
  const written = moment => multiply(subtract(moment, unit.onset), [unit.ratio[1], unit.ratio[0]]);
  const {tuplet, ratio, items: [{event: {count}}]} = unit;
  return fill(draft, written(start), written(end), [4, 4]).map(rest => ({...rest, tuplet, ratio, ...(count && {count})}));
}

// Slurs and ties need notes: they go when a note does.
const noteIds = events => events.filter(event => event.notes).flatMap(event => [event.id, ...event.notes.map(note => note.id)]);
const removeSpans = (draft, gone) => draft.apply(...draft.document.spans.filter(span => gone.has(span.from) || gone.has(span.to))
  .map(span => ({op: "remove", path: ["spans", "#" + span.id]})));

// Replaces the events of one track in one measure, and keeps the rest of the
// document consistent.
export function writeEvents(draft, context, track, events) {
  const voice = voiceFinder(draft.document)(context.id, track.staff, track.voice);
  let items = timeline(events, context.length);
  // Rests that stick out of the measure disappear.
  const loose = item => item?.event.rest && !item.event.tuplet;
  while (loose(items.at(-1)) && compare(items.at(-1).onset, context.length) >= 0) items.pop();
  if (loose(items.at(-1)) && compare(contentEnd(items), context.length) > 0) {
    const {onset} = items.pop();
    items.push(...timeline(fill(draft, onset, context.length, context.time), context.length));
  }
  const kept = items.map(item => item.event);
  const silent = kept.every(event => event.rest && !event.tuplet) && compare(contentEnd(items), context.length) <= 0;
  const remaining = new Set(silent ? [] : noteIds(kept));
  removeSpans(draft, new Set(noteIds(voice?.events ?? []).filter(id => !remaining.has(id))));
  if (silent) {
    if (voice) draft.apply({op: "remove", path: ["voices", "#" + voice.id]});
  } else if (voice) draft.apply({op: "set", path: ["voices", "#" + voice.id, "events"], value: kept});
  else draft.apply({op: "insert", path: ["voices"],
    value: {id: draft.newId("v"), measure: context.id, ...track, events: kept}});
}

export function appendMeasure(draft) {
  const first = !draft.document.measures.length;
  const id = draft.newId("m");
  draft.apply({op: "insert", path: ["measures"], value: {id, ...(first && {time: [4, 4], key: 0})}});
  return id;
}

export const durationName = ([n, d]) => {
  const {base, dots} = notated([n, d]);
  const name = {"2/1": "double whole", "1/1": "whole", "1/2": "half", "1/4": "quarter", "1/8": "eighth"}[base.join("/")]
    ?? `${base[1]}${base[1] % 10 === 2 ? "nd" : "th"}`;
  return ["", "dotted ", "double-dotted ", "triple-dotted "][dots] + name;
};

// Tuplet names that no event uses yet.
export function tupletNames(document) {
  const used = new Set(document.voices.flatMap(({events}) => events.map(item => item.tuplet)));
  let number = 0;
  return () => { do number++; while (used.has(`u${number}`)); return `u${number}`; };
}

const contains = (unit, onset) => compare(unit.onset, onset) <= 0 && compare(onset, unit.end) < 0;

const split = (list, from, to) => [list.filter(item => compare(item.end, from) <= 0), list.filter(item => compare(item.onset, to) >= 0)];
const eventsOf = units => units.flatMap(unit => unit.items.map(item => item.event));

// Puts events that last from `start` to `end` in a measure, replacing what is
// there. A tuplet that is touched goes as a whole.
export function splice(draft, context, track, start, end, events) {
  const items = eventsAt(draft.document, context, track);
  const written = contentEnd(items);
  const limit = compare(written, context.length) > 0 ? written : context.length;
  const [before, after] = split(timeUnits(items), start, end);
  writeEvents(draft, context, track, [
    ...eventsOf(before), ...fill(draft, before.at(-1)?.end ?? ZERO, start, context.time), ...events,
    ...fill(draft, end, after[0]?.onset ?? limit, context.time), ...eventsOf(after)]);
}

// Puts one event at a place, replacing what is there. `dur` is the written
// value. Inside a tuplet the event joins it; elsewhere a tuplet that is
// touched goes as a whole.
function put(draft, context, track, onset, dur, make) {
  const items = eventsAt(draft.document, context, track);
  const units = timeUnits(items);
  const inside = units.find(unit => unit.tuplet && contains(unit, onset));
  const refuse = where => { throw new Error(`a ${durationName(dur)} does not fit in the rest of the ${where}`); };
  let event, end;
  if (inside) {
    const {tuplet, ratio, items: [{event: {count}}]} = inside;
    end = add(onset, multiply(dur, ratio));
    if (compare(end, inside.end) > 0) refuse("tuplet");
    event = {...make(items), tuplet, ratio, ...(count && {count})};
    const [before, after] = split(inside.items, onset, end);
    const [unitsBefore, unitsAfter] = split(units, inside.onset, inside.end);
    writeEvents(draft, context, track, [
      ...eventsOf(unitsBefore), ...before.map(item => item.event),
      ...fillTuplet(draft, inside, contentEnd(before)[0] ? contentEnd(before) : inside.onset, onset), event,
      ...fillTuplet(draft, inside, end, after[0]?.onset ?? inside.end),
      ...after.map(item => item.event), ...eventsOf(unitsAfter)]);
  } else {
    end = add(onset, dur);
    const written = contentEnd(items);
    const limit = compare(written, context.length) > 0 ? written : context.length;
    if (compare(end, limit) > 0) refuse("measure");
    const {tuplet: _, ratio: __, count: ___, ...plain} = make(items);
    event = plain;
    splice(draft, context, track, onset, end, [event]);
  }
  return {event, end};
}

// The place that follows a point of a measure.
export function placeAfter(document, context, track, end) {
  if (compare(end, context.length) < 0) return {measure: context.id, ...track, onset: end};
  return {measure: document.measures[context.index + 1]?.id ?? null, ...track, onset: ZERO};
}

function tie(draft, from, to) {
  for (const note of from.notes ?? []) {
    const same = to.notes?.find(other => other.step === note.step && other.octave === note.octave && other.alter === note.alter);
    if (same && !draft.document.spans.some(span => span.type === "tie" && span.from === note.id && span.to === same.id))
      draft.apply({op: "insert", path: ["spans"], value: {id: draft.newId("x"), type: "tie", from: note.id, to: same.id}});
  }
}

// Makes an empty tuplet of `count` notes of one value in the time of `normal`.
function startTuplet(draft, context, track, onset, base, [count, normal]) {
  const total = multiply(base, [normal, 1]);
  const [value] = noteDurations(total);
  if (compare(value, total) !== 0) throw new Error("this tuplet has no simple length");
  const {event} = put(draft, context, track, onset, total, () => ({id: draft.newId("e"), dur: total, rest: true}));
  const voice = voiceFinder(draft.document)(context.id, track.staff, track.voice);
  const tuplet = tupletNames(draft.document)();
  const rests = Array.from({length: count}, () => ({id: draft.newId("e"), dur: base, rest: true,
    tuplet, ratio: fraction(normal, count), count}));
  // A silent measure stores nothing, not even the rest that was just written.
  const events = voice ? voice.events.flatMap(item => item.id === event.id ? rests : [item])
    : [...fill(draft, ZERO, onset, context.time), ...rests, ...fill(draft, add(onset, total), context.length, context.time)];
  writeEvents(draft, context, track, events);
}

// Enters notes or, without pitches, a rest, and returns the operations and
// the place that follows. What does not fit in a measure continues, tied, in
// the next one. Options: `tuplet` [count, normal] starts a tuplet where there
// is none; `tieFrom` is the event to tie to the first new one.
export function enterEvent(document, place, dur, pitches = null, {tuplet = null, base = dur, tieFrom = null} = {}) {
  for (const pitch of pitches ?? []) checkRange(diatonic(pitch));
  const draft = new Draft(document);
  const track = trackOf(place);
  const values = parts => { if (!parts) throw new Error(`a ${durationName(dur)} cannot be split here`); return parts; };
  let here = place, previous = tieFrom && locate(document, tieFrom).event, alters = null;
  const pending = [dur];
  while (pending.length) {
    const onset = here.measure === null ? ZERO : here.onset;
    const measure = here.measure ?? appendMeasure(draft);
    const context = contextOf(draft.document, measure);
    const inTuplet = () => timeUnits(eventsAt(draft.document, context, track)).some(unit => unit.tuplet && contains(unit, onset));
    if (tuplet && !inTuplet()) startTuplet(draft, context, track, onset, base, tuplet);
    const written = contentEnd(eventsAt(draft.document, context, track));
    const room = subtract(compare(written, context.length) > 0 ? written : context.length, onset);
    let part = pending.shift();
    if (!inTuplet() && compare(part, room) > 0) {
      const [first, ...others] = values(noteDurations(room));
      pending.unshift(...others, ...values(noteDurations(subtract(part, room))));
      part = first;
    }
    const {event, end} = put(draft, context, track, onset, part, items => {
      const id = draft.newId("e");
      if (!pitches) return {id, dur: part, rest: true};
      alters ??= pitches.map(pitch => pitch.alter ?? impliedAlter(items, onset, context.key, pitch.step, pitch.octave));
      return {id, dur: part, notes: pitches.map(({step, octave}, i) => ({id: draft.newId("n"), step, alter: alters[i], octave}))};
    });
    if (previous) tie(draft, previous, event);
    previous = event;
    here = placeAfter(draft.document, context, track, end);
  }
  return {operations: draft.operations, next: here};
}

export function setDuration(document, ids, dur) {
  const draft = new Draft(document);
  for (const id of eventIds(document, ids)) {
    // A longer earlier event may have replaced this one.
    const found = locate(draft.document, id);
    if (!found || found.event.dur?.join() === dur.join()) continue;
    const event = {...found.event, dur, ...(found.event.rest && {rest: true})};
    put(draft, found.context, found.track, found.onset, dur, () => event);
  }
  return draft.operations;
}

// Notes joined by ties sound as one: pitch changes apply to all of them.
export function withTied(document, ids) {
  const wanted = new Set(notesOf(document, ids).map(({note}) => note.id));
  const ties = document.spans.filter(span => span.type === "tie");
  for (let size = -1; size !== wanted.size;) {
    size = wanted.size;
    for (const {from, to} of ties) if (wanted.has(from) || wanted.has(to)) { wanted.add(from); wanted.add(to); }
  }
  return [...wanted];
}

// The event after another one in the same staff, across barlines.
function eventAfter(document, id) {
  const {voice, index, context} = locate(document, id);
  if (voice.events[index + 1]) return voice.events[index + 1];
  const next = document.measures[context.index + 1];
  return next ? voiceFinder(document)(next.id, voice.staff, voice.voice)?.events[0] ?? null : null;
}

// Ties notes to the ones that follow, or removes the ties if all are there.
export function toggleTies(document, ids) {
  const draft = new Draft(document);
  const present = [];
  let possible = 0;
  for (const id of eventIds(document, ids)) {
    const {event} = locate(document, id);
    const next = eventAfter(document, id);
    for (const note of event.notes ?? []) {
      if (!ids.includes(id) && !ids.includes(note.id)) continue;
      const same = next?.notes?.find(other => other.step === note.step && other.octave === note.octave && other.alter === note.alter);
      if (!same) continue;
      possible++;
      const old = document.spans.find(span => span.type === "tie" && span.from === note.id && span.to === same.id);
      if (old) present.push(old);
      else draft.apply({op: "insert", path: ["spans"], value: {id: draft.newId("x"), type: "tie", from: note.id, to: same.id}});
    }
  }
  if (!possible) throw new Error("a tie needs the same note right after");
  return present.length < possible ? draft.operations : present.map(span => ({op: "remove", path: ["spans", "#" + span.id]}));
}

// Adds a note to an event, making a chord. A rest becomes a note.
export function addToChord(document, id, {step, octave, alter}) {
  checkRange(diatonic({step, octave}));
  const {event, voice, context, items, onset} = locate(document, id);
  if (event.notes?.some(note => note.step === step && note.octave === octave)) throw new Error("the chord already has this note");
  if (event.rest === "measure") throw new Error("write a note first");
  const draft = new Draft(document);
  const note = {id: draft.newId("n"), step, alter: alter ?? impliedAlter(items, onset, context.key, step, octave), octave};
  const {rest: _, ...sound} = event;
  draft.apply({op: "set", path: ["voices", "#" + voice.id, "events", "#" + event.id],
    value: {...sound, notes: [...(event.notes ?? []), note].sort((a, b) => diatonic(a) - diatonic(b))}});
  return draft.operations;
}
// The first note with this letter above the top of a chord.
export function pitchAbove(document, id, step) {
  const top = Math.max(...locate(document, id).event.notes.map(diatonic));
  const letter = diatonic({step, octave: 0});
  return {step, octave: Math.floor((top - letter) / 7) + 1};
}

// Turns events into rests and takes single notes out of chords. A tuplet left
// with rests only becomes plain rests. In an overfull measure what sticks out
// goes away. Where a staff has two voices, deleting a rest hides it.
export function deleteEvents(document, ids) {
  const draft = new Draft(document);
  const wanted = new Set(ids);
  const find = voiceFinder(document);
  for (const voice of document.voices) {
    if (!voice.events.some(event => wanted.has(event.id) || event.notes?.some(note => wanted.has(note.id)))) continue;
    const context = contextOf(document, voice.measure);
    const events = voice.events.map(event => {
      const notes = wanted.has(event.id) ? [] : (event.notes ?? []).filter(note => !wanted.has(note.id));
      if (notes.length) return notes.length === event.notes.length ? event : {...event, notes};
      const {notes: _, articulations: __, lyrics: ___, ...rest} = event;
      const hide = event.rest && VOICES.some(other => other !== voice.voice && find(voice.measure, voice.staff, other));
      return {...rest, rest: event.rest ?? true, ...(hide && {hidden: true})};
    });
    writeEvents(draft, context, trackOf(voice), timeUnits(timeline(events, context.length)).flatMap(unit =>
      unit.tuplet && unit.items.every(({event}) => event.rest) ? fill(draft, unit.onset, unit.end, context.time)
        : unit.items.map(item => item.event)));
  }
  return draft.operations;
}

// The notes named by event ids or by their own ids.
export function notesOf(document, ids) {
  const wanted = new Set(ids);
  return document.voices.flatMap(voice => voice.events.flatMap(event =>
    (event.notes ?? []).filter(note => wanted.has(event.id) || wanted.has(note.id)).map(note => ({note, voice, event,
      path: ["voices", "#" + voice.id, "events", "#" + event.id, "notes", "#" + note.id]}))));
}

// Refuses changes that would put two notes of a chord on the same line.
export function checkChords(document, operations) {
  const after = applyOperations(document, operations);
  for (const {events} of after.voices)
    for (const {notes = []} of events)
      if (notes.length > 1 && new Set(notes.map(diatonic)).size < notes.length) throw new Error("the chord already has this note");
  return operations;
}

// Moves notes along the staff. The new notes follow the key.
export function movePitch(document, ids, steps) {
  const keys = new Map(measureContexts(document).map(context => [context.id, context.key]));
  return checkChords(document, notesOf(document, withTied(document, ids)).map(({note, voice, path}) => {
    const number = diatonic(note) + steps;
    checkRange(number);
    const {step, octave} = fromDiatonic(number);
    // An octave keeps the accidental; other moves follow the key.
    const alter = steps % 7 === 0 ? note.alter : keyAlter(keys.get(voice.measure), step);
    return {op: "set", path, value: {...note, step, octave, alter}};
  }));
}

// Raises (1) or lowers (-1) notes by a semitone, on the same line or space.
export function changeAlter(document, ids, amount) {
  return notesOf(document, withTied(document, ids)).filter(({note}) => Math.abs(note.alter + amount) <= 2)
    .map(({note, path}) => ({op: "set", path: [...path, "alter"], value: note.alter + amount}));
}
export function setAlter(document, ids, alter) {
  return notesOf(document, withTied(document, ids)).filter(({note}) => note.alter !== alter)
    .map(({path}) => ({op: "set", path: [...path, "alter"], value: alter}));
}

// The octave that brings a letter nearest to the previous note of the voice. At
// the start it is near the middle of the staff, or lower for a second voice.
export function nearestPitch(document, place, step) {
  const clef = staffList(document).find(staff => staff.id === place.staff).clef;
  const contexts = measureContexts(document);
  let from = place.measure === null ? contexts.length - 1 : contexts.findIndex(context => context.id === place.measure);
  let reference = null, limit = place.measure === null ? null : place.onset;
  for (; from >= 0 && reference === null; from--, limit = null) {
    const last = eventsAt(document, contexts[from], place)
      .findLast(item => item.event.notes && (limit === null || compare(item.onset, limit) < 0));
    if (last) reference = diatonic(last.event.notes.at(-1));
  }
  reference ??= diatonic(noteAtPosition(place.voice === 2 ? 0 : 4, clef));
  const letter = diatonic({step, octave: 0});
  return {step, octave: Math.round((reference - letter) / 7)};
}

// The moments of a measure where a track can be written: the start of its own
// events and, where it rests, also of the events of other tracks.
export function onsetsOf(document, context, track) {
  const own = timeUnits(eventsAt(document, context, track));
  const onsets = own.flatMap(unit => unit.items.map(item => item.onset));
  for (const other of tracksOf(document))
    for (const {onset} of eventsAt(document, context, other)) {
      const unit = own.find(item => contains(item, onset));
      const free = own.length ? unit && !unit.tuplet && unit.items[0].event.rest : compare(onset, context.length) < 0;
      if (free && restDurations(unit?.onset ?? ZERO, onset, context.time)) onsets.push(onset);
    }
  if (!onsets.length) onsets.push(ZERO);
  return onsets.sort(compare).filter((onset, i) => i === 0 || compare(onset, onsets[i - 1]) !== 0);
}

// The places an insertion point can stop at in one track, in order. The last
// one is the measure that does not exist yet.
export function placesOf(document, place) {
  const track = trackOf(place);
  return [...measureContexts(document).flatMap(context =>
    onsetsOf(document, context, track).map(onset => ({measure: context.id, ...track, onset}))), {measure: null, ...track, onset: ZERO}];
}

const indexOfPlace = (places, place) =>
  places.findLastIndex(other => other.measure === place.measure && compare(other.onset, place.onset) <= 0);

// Moves the insertion point by events.
export function stepPlace(document, place, amount) {
  const places = placesOf(document, place);
  const at = indexOfPlace(places, place);
  return places[Math.min(places.length - 1, Math.max(0, (at < 0 ? places.length - 1 : at) + amount))];
}

// The place before the insertion point, and the event of the track there.
export function eventBefore(document, place) {
  const places = placesOf(document, place);
  const before = places[indexOfPlace(places, place) - 1];
  if (!before) return null;
  const context = contextOf(document, before.measure);
  const item = eventsAt(document, context, before).find(unit => contains(unit, before.onset));
  return {place: before, id: item?.event.id ?? null, sounds: Boolean(item?.event.notes)};
}

// ---- Measures ----

export function addMeasures(document, count) {
  const draft = new Draft(document);
  for (let i = 0; i < count; i++) appendMeasure(draft);
  return draft.operations;
}

const measurePath = (id, ...rest) => ["measures", "#" + id, ...rest];
const setField = (id, field, value) => ({op: "set", path: measurePath(id, field), value});

// Measures whose length follows the given one: up to the next time signature.
function ruledBy(document, id) {
  const contexts = measureContexts(document);
  const from = contexts.findIndex(context => context.id === id);
  const next = contexts.findIndex(({measure}, i) => i > from && measure.time);
  return contexts.slice(from, next < 0 ? undefined : next);
}

// Fills measures that became too short. Longer ones stay as they are and are
// shown as overfull: only the user can decide what to cut.
function refill(draft, id) {
  for (const context of ruledBy(draft.document, id))
    for (const track of tracksOf(draft.document)) {
      const items = eventsAt(draft.document, context, track);
      if (items.length && !items.some(({event}) => event.rest === "measure"))
        writeEvents(draft, context, track, [...items.map(item => item.event),
          ...fill(draft, contentEnd(items), context.length, context.time)]);
    }
}

export function setTime(document, id, time) {
  const draft = new Draft(document);
  draft.apply(setField(id, "time", time));
  refill(draft, id);
  return draft.operations;
}

export const setKey = (id, key) => [setField(id, "key", key)];
export const setBarline = (document, id, barline) => barline !== "auto" ? [setField(id, "barline", barline)]
  : contextOf(document, id).measure.barline === undefined ? [] : [{op: "remove", path: measurePath(id, "barline")}];

// A measure may be shorter or longer than its time signature, as a pickup is.
export function setLength(document, id, length) {
  const draft = new Draft(document);
  const {measure} = contextOf(document, id);
  if (length) draft.apply(setField(id, "length", length));
  else if (measure.length) draft.apply({op: "remove", path: measurePath(id, "length")});
  refill(draft, id);
  return draft.operations;
}

export function insertMeasure(document, before) {
  const draft = new Draft(document);
  const {measure, index} = contextOf(document, before);
  const value = {id: draft.newId("m")};
  // A new first measure takes over the signatures.
  if (index === 0) {
    value.time = measure.time;
    if (measure.key !== undefined) value.key = measure.key;
  }
  draft.apply({op: "insert", path: ["measures"], value, before});
  if (index === 0) for (const field of ["time", "key"])
    if (measure[field] !== undefined) draft.apply({op: "remove", path: measurePath(before, field)});
  return draft.operations;
}

export function deleteMeasure(document, id) {
  const draft = new Draft(document);
  const context = contextOf(document, id);
  const next = document.measures[context.index + 1];
  for (const voice of document.voices.filter(voice => voice.measure === id)) {
    removeSpans(draft, new Set(voice.events.flatMap(event => [event.id, ...(event.notes ?? []).map(note => note.id)])));
    draft.apply({op: "remove", path: ["voices", "#" + voice.id]});
  }
  // The following measures keep their time and key.
  if (next) for (const field of ["time", "key"])
    if (context.measure[field] !== undefined && next[field] === undefined) draft.apply(setField(next.id, field, context[field]));
  removeMarks(draft, mark => mark.measure === id);
  draft.apply({op: "remove", path: measurePath(id)});
  return draft.operations;
}

const removeMarks = (draft, test) => draft.apply(...(draft.document.marks ?? []).filter(test)
  .map(mark => ({op: "remove", path: ["marks", "#" + mark.id]})));

// Empties all the voices of a staff in a measure, and takes away its marks.
export function clearMeasure(document, id, staff) {
  const draft = new Draft(document);
  const context = contextOf(document, id);
  for (const voice of VOICES)
    if (eventsAt(document, context, {staff, voice}).length) writeEvents(draft, context, {staff, voice}, []);
  removeMarks(draft, mark => mark.measure === id && mark.staff === staff && mark.type !== "tempo");
  return draft.operations;
}

export function setClef(document, staff, clef) {
  const {part} = staffList(document).find(({id}) => id === staff);
  return [{op: "set", path: ["parts", "#" + part.id, "staves", "#" + staff, "clef"], value: clef}];
}
