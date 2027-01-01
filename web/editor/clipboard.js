// Copying and pasting music. No browser access: the page only carries text.
//
// A fragment is a stretch of music without measures. Its onsets count from the
// start of the stretch, and its staves from the highest one that was copied:
//
//   {format, version, length, tracks: [{staff, voice, items: [{onset, event}]}],
//    spans, marks: [{staff, onset, type, text, until}]}
//
// Pasting replaces the whole stretch in every voice that was copied. Moments
// where a voice has no item are rests.
import {createDocument, GRACES, validateDocument} from "../model/document.js";
import {add, compare, isFraction, subtract} from "../model/fraction.js";
import {measureContexts, namesIn, noteDurations, staffList, timeline, timeUnits} from "../model/music.js";
import {applyOperations} from "../model/operations.js";
import {appendMeasure, contextOf, deleteEvents, Draft, eventsAt, fill, placeAfter, splice, tracksOf, tupletNames} from "./notes.js";

const FORMAT = "grafite.mezzoforte.fragment", VERSION = 2;
const LONGEST = [4000, 1];     // whole notes
const ZERO = [0, 1];
const smaller = (a, b) => compare(a, b) < 0 ? a : b;
const larger = (a, b) => compare(a, b) > 0 ? a : b;

// Copies events, named by their ids, or single notes of chords. Tuplets are
// copied whole. Returns the fragment and the ids of the notes that are in it.
// `whole`, {measures, staves}, makes it as long as those measures, silence included.
export function copyNotes(document, ids, whole = null) {
  const wanted = new Set(ids);
  const staves = staffList(document).map(staff => staff.id);
  const tracks = new Map(), wholeStaves = new Set(), copied = [];
  let start = null, end = null, at = ZERO;
  const measures = new Map(measureContexts(document).map(context => {
    const entry = [context.id, {context, start: at}];
    at = add(at, context.length);
    return entry;
  }));
  for (const voice of document.voices) {
    const {context, start: base} = measures.get(voice.measure);
    for (const unit of timeUnits(timeline(voice.events, context.length))) {
      if (!unit.items.some(({event}) => namesIn(event).some(id => wanted.has(id)))) continue;
      if (compare(unit.end, context.length) > 0) throw new Error(`measure ${context.number} is too full to copy`);
      start = start ? smaller(start, add(base, unit.onset)) : add(base, unit.onset);
      end = end ? larger(end, add(base, unit.end)) : add(base, unit.end);
      const key = `${voice.staff} ${voice.voice}`;
      if (!tracks.has(key)) tracks.set(key, {staff: staves.indexOf(voice.staff), voice: voice.voice, items: []});
      for (const {event, onset} of unit.items) {
        if (event.rest === "measure") continue;
        const all = unit.tuplet || wanted.has(event.id) || !event.notes || event.notes.every(note => wanted.has(note.id));
        const value = all ? event : {...event, notes: event.notes.filter(note => wanted.has(note.id))};
        if (all) wholeStaves.add(voice.staff);
        if (event.notes) copied.push(...(all ? [event.id] : value.notes.map(note => note.id)));
        tracks.get(key).items.push({onset: add(base, onset), event: value});
      }
    }
  }
  if (whole) {
    const [first, last] = [whole.measures[0], whole.measures.at(-1)].map(id => measures.get(id));
    [start, end] = [first.start, add(last.start, last.context.length)];
    for (const staff of whole.staves) if (!tracks.has(`${staff} 1`)) tracks.set(`${staff} 1`, {staff: staves.indexOf(staff), voice: 1, items: []});
    for (const staff of whole.staves) wholeStaves.add(staff);
  }
  if (!tracks.size) throw new Error("select the notes to copy first");
  const list = [...tracks.values()].sort((a, b) => a.staff - b.staff || a.voice - b.voice);
  const top = list[0].staff;
  for (const track of list) {
    track.staff -= top;
    track.items = track.items.map(({onset, event}) => ({onset: subtract(onset, start), event})).sort((a, b) => compare(a.onset, b.onset));
  }
  const inside = new Set(list.flatMap(({items}) => items.flatMap(({event}) => namesIn(event))));
  const marks = (document.marks ?? []).filter(mark => mark.type !== "tempo" && wholeStaves.has(mark.staff)).flatMap(mark => {
    const onset = add(measures.get(mark.measure).start, mark.onset);
    if (compare(onset, start) < 0 || compare(onset, end) >= 0) return [];
    const {measure: _, until, ...rest} = mark;
    // A hairpin that goes on after the copied music stops with it.
    const last = until && smaller(add(measures.get(until.measure).start, until.onset), end);
    return [{...rest, ...(until && {until: subtract(last, start)}), staff: staves.indexOf(mark.staff) - top, onset: subtract(onset, start)}];
  });
  return {ids: copied, fragment: {format: FORMAT, version: VERSION, length: subtract(end, start), tracks: list,
    spans: document.spans.filter(span => inside.has(span.from) && inside.has(span.to)), marks}};
}

// Takes away the notes that were copied, and the marks that went with them. A
// mark stays where the staff still has a note at that moment.
export function cutNotes(document, {ids, fragment}) {
  const operations = deleteEvents(document, ids);
  const after = applyOperations(document, operations);
  const contexts = new Map(measureContexts(after).map(context => [context.id, context]));
  const names = new Set(fragment.marks.map(mark => mark.id));
  const sounds = ({measure, staff, onset}) => tracksOf(after).filter(track => track.staff === staff).some(track =>
    eventsAt(after, contexts.get(measure), track).some(item => item.event.notes && compare(item.onset, onset) <= 0 && compare(onset, item.end) < 0));
  return [...operations, ...(after.marks ?? []).filter(mark => names.has(mark.id) && !sounds(mark))
    .map(mark => ({op: "remove", path: ["marks", "#" + mark.id]}))];
}

export const serializeFragment = fragment => JSON.stringify(fragment);

// Checks a fragment by putting its pieces in a document of one long measure.
function isSound({length, tracks, spans, marks}) {
  if (!isFraction(length) || compare(length, ZERO) <= 0 || compare(length, LONGEST) > 0 || !tracks.length) return false;
  const staff = number => `fragment-staff-${number}`;
  const isStaff = number => Number.isInteger(number) && number >= 0 && number < 100;
  if (![...tracks, ...marks].every(item => isStaff(item.staff))) return false;
  const staves = Array.from({length: Math.max(...tracks.map(track => track.staff)) + 1}, (_, i) => ({id: staff(i), clef: "G2"}));
  const errors = validateDocument({...createDocument(), parts: [{id: "fragment-part", name: "", staves}],
    measures: [{id: "fragment-measure", time: [4, 4], length}],
    voices: tracks.map((track, i) => ({id: `fragment-voice-${i}`, measure: "fragment-measure", staff: staff(track.staff), voice: track.voice,
      events: track.items.map(item => item.event)})),
    spans, marks: marks.map(({until, ...mark}) => ({...mark, staff: staff(mark.staff), measure: "fragment-measure",
      ...(until !== undefined && {until: {measure: "fragment-measure", onset: until}})}))});
  return !errors.length && marks.every(mark => mark.type !== "tempo" && compare(mark.onset, length) < 0 && (!mark.until || compare(mark.until, length) <= 0)) && tracks.every(({items}) => {
    let end = ZERO, tuplet;
    return withEnds(items).every(item => {
      const joined = tuplet !== undefined && item.event.tuplet === tuplet;
      const good = isFraction(item.onset) && item.event.rest !== "measure" && compare(item.end, length) <= 0 &&
        (joined ? compare(item.onset, end) === 0 : compare(item.onset, end) >= 0);
      ({end, event: {tuplet}} = item);
      return good;
    });
  });
}
const withEnds = items => items.map(({onset, event}) => ({onset, event, end: add(onset, timeline([event], ZERO)[0].duration)}));

// The fragment in a text, or null when the text is something else.
export function parseFragment(text) {
  let fragment;
  try { fragment = JSON.parse(text); } catch { return null; }
  if (fragment?.format !== FORMAT) return null;
  if (fragment.version !== VERSION) throw new Error("these notes come from another version of Mezzoforte");
  let sound = false;
  try { sound = isSound(fragment); } catch { /* not even the right shape */ }
  if (!sound) throw new Error("the copied notes are damaged");
  return fragment;
}

// Writes a fragment from a place on. Music of a single voice goes to the voice
// of the place, if it has one; otherwise each voice keeps its number. Returns
// the operations, the ids of the new notes, the place that follows, and the
// first and last new id for each old one.
export function pasteNotes(document, place, fragment) {
  const {length, tracks} = fragment;
  const staves = staffList(document).map(staff => staff.id);
  const first = staves.indexOf(place.staff);
  const count = Math.max(...tracks.map(track => track.staff)) + 1;
  if (first + count > staves.length) throw new Error(`these notes need ${count} staves, from this one down`);
  const oneVoice = new Set(tracks.map(track => track.voice)).size === 1;
  const draft = new Draft(document);
  const names = tupletNames(document);
  const heads = new Map(), tails = new Map(), ids = [];   // old id -> first and last new one

  // What falls in each measure. `shift` turns time in the fragment into time
  // in the measure.
  const stretches = [];
  let {measure, onset} = place;
  if (measure === null) onset = ZERO;
  if ((onset[1] & (onset[1] - 1)) !== 0) throw new Error("notes cannot be pasted inside a tuplet");
  for (let from = ZERO; compare(from, length) < 0;) {
    measure ??= appendMeasure(draft);     // first: it changes the draft
    const context = contextOf(draft.document, measure);
    const room = subtract(context.length, onset);
    if (compare(room, ZERO) <= 0) throw new Error("this measure is too full");
    const to = smaller(add(from, room), length);
    stretches.push({context, from, to, shift: subtract(onset, from)});
    [from, onset, measure] = [to, ZERO, draft.document.measures[context.index + 1]?.id ?? null];
  }

  const rename = (item, prefix, last) => {
    const id = draft.newId(prefix);
    if (!heads.has(item.id)) heads.set(item.id, id);
    if (last) tails.set(item.id, id);
    return {...item, id};
  };
  const renamed = (event, {notes = event.notes, last = true, ...changes} = {}) => {
    const copy = {...rename(event, "e", last), ...changes};
    for (const list of GRACES) if (copy[list])
      copy[list] = copy[list].map(small => ({...rename(small, "e", true), notes: small.notes.map(note => rename(note, "n", true))}));
    if (notes) {
      copy.notes = notes.map(note => rename(note, "n", last));
      ids.push(copy.id);
    }
    return copy;
  };
  // A note over a barline becomes several, joined by ties.
  const links = [];
  const pieces = (event, lengths) => {
    const made = lengths.map((dur, i) => {
      const last = i === lengths.length - 1;
      const {articulations = [], lyrics, grace, after, ...plain} = event;
      const signs = articulations.filter(name => name === "fermata" ? last : i === 0);
      return renamed(plain, {dur, last, ...(signs.length && {articulations: signs}), ...(i === 0 && lyrics && {lyrics}),
        ...(i === 0 && grace && {grace}), ...(last && after && {after}),
        notes: i === 0 ? event.notes : event.notes.map(({fingering: _, ...note}) => note)});
    });
    made.slice(1).forEach((event, i) => event.notes.forEach((note, j) => links.push([made[i].notes[j].id, note.id])));
    return made;
  };

  for (const track of tracks) {
    const target = {staff: staves[first + track.staff], voice: oneVoice && place.voice || track.voice};
    const shared = tracks.some(other => other !== track && other.staff === track.staff);
    const parts = stretches.map(() => []);
    for (const unit of timeUnits(withEnds(track.items))) {
      let i = stretches.findIndex(stretch => compare(unit.onset, stretch.to) < 0);
      if (unit.tuplet) {
        if (compare(unit.end, stretches[i].to) > 0) throw new Error("a tuplet would cross a barline there");
        const tuplet = names();
        parts[i].push({onset: unit.onset, end: unit.end, events: unit.items.map(({event}) => renamed(event, {tuplet}))});
        continue;
      }
      const [{event}] = unit.items;
      const cuts = [];
      for (let at = unit.onset; compare(at, unit.end) < 0; i++) {
        const end = smaller(unit.end, stretches[i].to);
        cuts.push({i, onset: at, end});
        at = end;
      }
      if (event.rest) {
        // Only a staff with two voices has rests that are hidden.
        const {hidden, ...rest} = event;
        const unseen = hidden && shared && {hidden};
        for (const {i, onset, end} of cuts) {
          const {context, shift} = stretches[i];
          if (cuts.length === 1) parts[i].push({onset, end, events: [renamed({...rest, ...unseen})]});
          else parts[i].push({onset, end, events: fill(draft, add(onset, shift), add(end, shift), context.time).map(item => ({...item, ...unseen}))});
        }
        continue;
      }
      const lengths = cuts.map(({onset, end}) => noteDurations(subtract(end, onset)));
      if (lengths.includes(null)) throw new Error("a note cannot be divided at the barline there");
      const made = pieces(event, lengths.flat());
      cuts.forEach(({i, onset, end}, k) => parts[i].push({onset, end, events: made.splice(0, lengths[k].length)}));
    }
    stretches.forEach(({context, from, to, shift}, i) => {
      const events = [];
      let at = from;
      const rests = end => fill(draft, add(at, shift), add(end, shift), context.time);
      for (const part of parts[i]) {
        events.push(...rests(part.onset), ...part.events);
        at = part.end;
      }
      events.push(...rests(to));
      splice(draft, context, target, add(from, shift), add(to, shift), events);
    });
  }

  const insert = (list, value) => draft.apply(draft.document[list] ? {op: "insert", path: [list], value} : {op: "set", path: [list], value: [value]});
  for (const [from, to] of links) insert("spans", {id: draft.newId("x"), type: "tie", from, to});
  for (const span of fragment.spans) {
    const [from, to] = span.type === "tie" ? [tails, heads] : [heads, tails];
    insert("spans", {...span, id: draft.newId("x"), from: from.get(span.from), to: to.get(span.to)});
  }
  for (const mark of fragment.marks) {
    const {context, shift} = stretches.find(stretch => compare(mark.onset, stretch.to) < 0);
    const last = mark.until && stretches.find(stretch => compare(mark.until, stretch.to) <= 0);
    const value = {...mark, ...(last && {until: {measure: last.context.id, onset: add(mark.until, last.shift)}}), id: draft.newId("k"), measure: context.id, staff: staves[first + mark.staff], onset: add(mark.onset, shift)};
    const old = draft.document.marks?.find(other => other.type === value.type && other.measure === value.measure &&
      other.staff === value.staff && compare(other.onset, value.onset) === 0);
    if (old) draft.apply({op: "remove", path: ["marks", "#" + old.id]});
    insert("marks", value);
  }
  const {context, to, shift} = stretches.at(-1);
  return {operations: draft.operations, ids, heads, tails, next: placeAfter(draft.document, context, {staff: place.staff, voice: place.voice ?? 1}, add(to, shift))};
}
