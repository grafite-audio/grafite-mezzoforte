// Moving notes to the other voice, or to the staff above or below. The pitch
// does not change. No browser access.
import {compare} from "../model/fraction.js";
import {diatonic, measureContexts, staffList, timeline, timeUnits} from "../model/music.js";
import {Draft, eventsAt, fill, locate, splice, tupletNames, withTied, writeEvents} from "./notes.js";

const byPitch = (a, b) => diatonic(a) - diatonic(b);
const allRests = unit => unit.items.every(({event}) => event.rest);
const sameTime = (a, b) => a.items.length === b.items.length && a.items.every((item, i) =>
  compare(item.onset, b.items[i].onset) === 0 && compare(item.end, b.items[i].end) === 0 && String(item.event.dur) === String(b.items[i].event.dur));

function join(there, moved) {
  if (moved.rest) return there;
  const {tuplet, ratio, count} = there;
  if (there.rest) return {...moved, ...(tuplet && {tuplet, ratio, ...(count && {count})})};
  const notes = [...there.notes, ...moved.notes].sort(byPitch);
  if (new Set(notes.map(diatonic)).size < notes.length) throw new Error("the chord already has this note");
  const articulations = [...new Set([...there.articulations ?? [], ...moved.articulations ?? []])];
  const verses = new Set((there.lyrics ?? []).map(lyric => lyric.verse));
  const lyrics = [...there.lyrics ?? [], ...(moved.lyrics ?? []).filter(lyric => !verses.has(lyric.verse))].sort((a, b) => a.verse - b.verse);
  return {...there, notes, ...(articulations.length && {articulations}), ...(lyrics.length && {lyrics}),
    ...(moved.grace && !there.grace && {grace: moved.grace}), ...(moved.after && !there.after && {after: moved.after})};
}

// `to` is {voice: true} for the other voice, or {staff: -1} or {staff: 1} for
// the staff above or below. Notes go where there are rests, or join notes that
// start and end with them; anything else is refused, so no music is lost.
// Tied notes move together. Returns the operations, what to select and how
// many slurs had to go because their ends are on two staves.
export function moveNotes(document, ids, to) {
  const wanted = new Set(withTied(document, ids));
  if (!wanted.size) throw new Error("select the notes to move first");
  const staves = staffList(document).map(staff => staff.id);
  const contexts = new Map(measureContexts(document).map(context => [context.id, context]));
  const draft = new Draft(document), names = tupletNames(document), renamed = new Map();
  const moves = [];

  // First every note leaves its place, so that two voices can change places.
  for (const voice of document.voices) {
    const count = event => (event.notes ?? []).filter(note => wanted.has(note.id)).length;
    if (!voice.events.some(count)) continue;
    const context = contexts.get(voice.measure);
    const track = {staff: voice.staff, voice: voice.voice};
    const target = to.staff ? {...track, staff: staves[staves.indexOf(voice.staff) + to.staff]} : {...track, voice: voice.voice === 1 ? 2 : 1};
    if (!target.staff) throw new Error(`there is no staff ${to.staff < 0 ? "above" : "below"}`);
    const rest = ({dur, tuplet, ratio, count}) => ({id: draft.newId("e"), dur, rest: true, ...(tuplet && {tuplet, ratio, ...(count && {count})})});
    const kept = timeUnits(timeline(voice.events, context.length)).flatMap(unit => {
      if (!unit.items.some(({event}) => count(event))) return unit.items.map(({event}) => event);
      if (compare(unit.end, context.length) > 0) throw new Error(`measure ${context.number} is too full`);
      const taken = [], left = [];
      const tuplet = unit.tuplet && names();
      for (const {event} of unit.items) {
        const moving = (event.notes ?? []).filter(note => wanted.has(note.id));
        const all = moving.length && moving.length === event.notes.length;
        const {lyrics, grace, after, ...plain} = event;
        taken.push({...(!moving.length ? rest(event) : all ? event : {...plain, id: draft.newId("e"), notes: moving}), ...(tuplet && {tuplet})});
        left.push(!moving.length ? event : all ? rest(event) : {...event, notes: event.notes.filter(note => !wanted.has(note.id))});
      }
      moves.push({context, target, unit, events: taken});
      return unit.tuplet && left.every(event => event.rest) ? fill(draft, unit.onset, unit.end, context.time) : left;
    });
    writeEvents(draft, context, track, kept);
  }

  for (const {context, target, unit, events} of moves) {
    const units = timeUnits(eventsAt(draft.document, context, target));
    const there = units.filter(other => compare(other.onset, unit.end) < 0 && compare(other.end, unit.onset) > 0);
    if (there.every(allRests)) splice(draft, context, target, unit.onset, unit.end, events);
    else if (there.length === 1 && sameTime(there[0], unit)) {
      const joined = there[0].items.map(({event}, i) => {
        if (event.notes && events[i].notes) renamed.set(events[i].id, event.id);
        return join(event, events[i]);
      });
      writeEvents(draft, context, target, units.flatMap(other => other === there[0] ? joined : other.items.map(({event}) => event)));
    } else throw new Error(`${to.staff ? "that staff" : "the other voice"} has notes of other lengths there, in measure ${context.number}`);
  }

  // Signs left with their notes: they come back, unless they would join two staves.
  const present = new Set(draft.document.spans.map(span => span.id));
  let lost = 0;
  for (const span of document.spans.filter(({id}) => !present.has(id))) {
    const from = renamed.get(span.from) ?? span.from, end = renamed.get(span.to) ?? span.to;
    const a = locate(draft.document, from), b = locate(draft.document, end);
    if (!a || !b || from === end || a.track.staff !== b.track.staff) { lost++; continue; }
    if (draft.document.spans.some(other => other.type === span.type && other.from === from && other.to === end)) continue;
    draft.apply({op: "insert", path: ["spans"], value: {...span, from, to: end}});
  }
  const selected = draft.document.voices.flatMap(voice => voice.events.flatMap(event => {
    const moved = (event.notes ?? []).filter(note => wanted.has(note.id));
    return moved.length && moved.length === event.notes.length ? [event.id] : moved.map(note => note.id);
  }));
  return {operations: draft.operations, ids: selected, lost};
}
