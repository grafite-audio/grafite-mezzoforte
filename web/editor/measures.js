// Measures and what belongs to them: signatures, clefs, barlines, repeats,
// breaks. Lists of operations, no browser access.
import {nextId} from "../model/document.js";
import {add, compare, multiply, subtract} from "../model/fraction.js";
import {clefFinder, contentEnd, measureContexts, namesIn, staffList, timeLength, timeline} from "../model/music.js";
import {applyOperations} from "../model/operations.js";
import {pasteNotes} from "./clipboard.js";
import {appendMeasure, contextOf, Draft, eventsAt, fill, removeSpans, tracksOf, VOICES, writeEvents} from "./notes.js";

const ZERO = [0, 1], LATE = [1e6, 1];     // after everything in a measure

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

// Without the signature that already holds, a change back leaves no trace.
function timeOperation(document, id, time) {
  const {index, measure} = contextOf(document, id);
  const before = index ? measureContexts(document)[index - 1].time : null;
  if (before?.join() !== time.join()) return [setField(id, "time", time)];
  return measure.time ? [{op: "remove", path: measurePath(id, "time")}] : [];
}

// Changes the time signature and leaves every note in its measure.
export function setTime(document, id, time) {
  const draft = new Draft(document);
  draft.apply(...timeOperation(document, id, time));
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

// A tie cannot go over new measures.
export function removeTiesOver(draft, index) {
  const order = new Map(draft.document.measures.map(({id}, i) => [id, i])), at = new Map();
  for (const voice of draft.document.voices) for (const name of voice.events.flatMap(namesIn)) at.set(name, order.get(voice.measure));
  draft.apply(...draft.document.spans.filter(span => span.type === "tie" && at.get(span.from) < index && at.get(span.to) >= index)
    .map(span => ({op: "remove", path: ["spans", "#" + span.id]})));
}

export function insertMeasure(document, before) {
  const draft = new Draft(document);
  const {measure, index} = contextOf(document, before);
  removeTiesOver(draft, index);
  const value = {id: draft.newId("m")};
  // Inside a first or second ending the new measure belongs to it.
  const {ending} = measure;
  if (ending && String(document.measures[index - 1]?.ending) === String(ending)) value.ending = ending;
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
    removeSpans(draft, new Set(voice.events.flatMap(namesIn)));
    draft.apply({op: "remove", path: ["voices", "#" + voice.id]});
  }
  // The following measures keep their time and key.
  if (next) for (const field of ["time", "key"])
    if (context.measure[field] !== undefined && next[field] === undefined) draft.apply(setField(next.id, field, context[field]));
  // A repeat that loses its first or last measure closes on the ones left.
  const {repeatStart, repeatEnd, break: end} = context.measure, before = document.measures[context.index - 1];
  if (repeatStart && !repeatEnd && next && !next.repeatStart) draft.apply(setField(next.id, "repeatStart", true));
  if (repeatEnd && !repeatStart && before && !before.repeatEnd) draft.apply(setField(before.id, "repeatEnd", repeatEnd));
  if (end && before && !before.break) draft.apply(setField(before.id, "break", end));
  // So does the clef that holds after it.
  const clefs = clefFinder(document);
  for (const {id: staff} of next ? staffList(document) : [])
    if (clefs.at(next.id, staff) !== (before ? clefs.at(before.id, staff, LATE) : staffList(document).find(item => item.id === staff).clef) &&
      !clefAt(document, {measure: next.id, staff, onset: ZERO})) draft.apply(...insertClef(draft, {measure: next.id, staff, onset: ZERO}, clefs.at(next.id, staff)));
  draft.apply(...(document.clefs ?? []).filter(change => change.measure === id).map(removeClef));
  // Hairpins that only start or end here keep the rest of their way.
  for (const mark of document.marks ?? []) {
    if (!mark.until || (mark.measure === id) === (mark.until.measure === id)) continue;
    draft.apply({op: "set", path: ["marks", "#" + mark.id], value: mark.measure === id ? {...mark, measure: next.id, onset: ZERO}
      : {...mark, until: {measure: before.id, onset: contextOf(document, before.id).length}}});
  }
  removeMarks(draft, mark => mark.measure === id);
  draft.apply({op: "remove", path: measurePath(id)});
  return draft.operations;
}

export function deleteMeasures(document, ids) {
  const draft = new Draft(document);
  for (const id of ids) draft.apply(...deleteMeasure(draft.document, id));
  return draft.operations;
}

const removeMarks = (draft, test) => draft.apply(...(draft.document.marks ?? []).filter(test)
  .map(mark => ({op: "remove", path: ["marks", "#" + mark.id]})));

// Empties all the voices of some staves in some measures, and takes away their marks.
export function clearMeasures(document, ids, staves) {
  const draft = new Draft(document);
  for (const id of ids) for (const staff of staves) {
    const context = contextOf(document, id);
    for (const voice of VOICES)
      if (eventsAt(document, context, {staff, voice}).length) writeEvents(draft, context, {staff, voice}, []);
  }
  removeMarks(draft, mark => ids.includes(mark.measure) && staves.includes(mark.staff) && mark.type !== "tempo");
  return draft.operations;
}

// ---- Clefs ----

const clefAt = (document, {measure, staff, onset}) => document.clefs?.find(change =>
  change.measure === measure && change.staff === staff && compare(change.onset, onset) === 0);
const removeClef = change => ({op: "remove", path: ["clefs", "#" + change.id]});
export function insertClef(draft, {measure, staff, onset}, clef) {
  const value = {id: draft.newId("c"), measure, staff, onset, clef};
  return [draft.document.clefs ? {op: "insert", path: ["clefs"], value} : {op: "set", path: ["clefs"], value: [value]}];
}

// Sets the clef from a moment of a staff to the next change. The clef that
// already holds there takes a change away.
export function setClef(document, place, clef) {
  const {measure, staff, onset} = place;
  const draft = new Draft(document), old = clefAt(document, place);
  if (old) draft.apply(removeClef(old));
  if (measure === document.measures[0]?.id && onset[0] === 0) {
    const {part} = staffList(document).find(({id}) => id === staff);
    draft.apply({op: "set", path: ["parts", "#" + part.id, "staves", "#" + staff, "clef"], value: clef});
  } else if (clefFinder(draft.document).at(measure, staff, onset) !== clef) draft.apply(...insertClef(draft, place, clef));
  return draft.operations;
}

// ---- Repeats, endings and breaks ----

const setOptional = (document, id, field, value) => value ? [setField(id, field, value)]
  : contextOf(document, id).measure[field] === undefined ? [] : [{op: "remove", path: measurePath(id, field)}];
export const setRepeatStart = (document, id, value) => setOptional(document, id, "repeatStart", value);
// `times` says how often the music is played, 2 or more; null for no repeat.
export const setRepeatEnd = (document, id, times) => setOptional(document, id, "repeatEnd", times);
export const setBreak = (document, id, value) => setOptional(document, id, "break", value);
export const setEnding = (document, ids, numbers) => ids.flatMap(id => setOptional(document, id, "ending", numbers));

// Reads "1", "1, 2" or "1-3"; null when there is nothing.
export function parseEnding(text) {
  if (!text.trim()) return null;
  const parts = text.trim().replace(/\.$/, "").split(/[\s,.]+/).map(part => part.match(/^(\d{1,2})(?:[-–](\d{1,2}))?$/));
  if (parts.includes(null)) throw new Error("write the numbers of an ending as 1, or 1, 2, or 1-3");
  const numbers = parts.flatMap(([, from, to = from]) => Array.from({length: Math.max(0, to - from + 1)}, (_, i) => Number(from) + i));
  return [...new Set(numbers)].sort((a, b) => a - b);
}

// ---- New barlines for the same music ----

// The music of some measures in one stretch, without the rests that only fill
// them. Notes that were tied only because of a barline are joined again.
function gather(document, measures, length) {
  const at = new Map(measures.map(({id}, i) => [id, multiply(length, [i, 1])]));
  const ties = new Map(document.spans.filter(span => span.type === "tie").map(span => [span.from, span]));
  const tracks = new Map(), same = new Map(), joined = new Set();
  const staves = staffList(document).map(staff => staff.id);
  const order = new Map(measures.map(({id}, i) => [id, i]));
  for (const voice of document.voices.filter(voice => at.has(voice.measure)).sort((a, b) => order.get(a.measure) - order.get(b.measure))) {
    const key = `${voice.staff} ${voice.voice}`;
    if (!tracks.has(key)) tracks.set(key, {staff: staves.indexOf(voice.staff), voice: voice.voice, items: []});
    const {items} = tracks.get(key);
    timeline(voice.events, length).forEach(({event, onset}, i) => {
      if (event.rest === "measure" || (event.rest && !event.tuplet && !event.hidden && !event.articulations)) return;
      const last = items.at(-1), start = add(at.get(voice.measure), onset);
      const plain = other => other.notes && !other.tuplet;
      const extra = (event.articulations ?? []).filter(name => name !== "fermata").length || event.lyrics || event.grace || last?.event.after ||
        event.notes?.some(note => note.fingering) || event.tremolo !== last?.event.tremolo || event.trillLine !== last?.event.trillLine;
      if (i === 0 && last && plain(last.event) && plain(event) && !extra && compare(add(last.onset, last.event.dur), start) === 0 &&
        last.event.notes.length === event.notes.length) {
        const links = last.event.notes.map(note => ties.get(last.tails?.get(note.id) ?? note.id));
        if (links.every(link => link && event.notes.some(note => note.id === link.to))) {
          const tails = new Map(last.event.notes.map((note, k) => [note.id, links[k].to]));
          links.forEach((link, k) => { joined.add(link.id); same.set(link.to, last.event.notes[k].id); });
          same.set(event.id, last.event.id);
          last.tails = tails;
          last.event = {...last.event, dur: add(last.event.dur, event.dur),
            ...(event.after && {after: event.after}),
            ...(event.articulations && {articulations: [...last.event.articulations ?? [], "fermata"]})};
          return;
        }
      }
      items.push({onset: start, event});
    });
  }
  return {tracks: [...tracks.values()].filter(track => track.items.length).map(track => ({...track, items: track.items.map(({onset, event}) => ({onset, event}))})),
    name: id => same.get(id) ?? id, joined};
}

// Which new measure takes over each property of the old ones. What stands at a
// start goes where that moment falls, and so does what stands at an end.
function newProperties(measures, length, next, count) {
  const ratio = ([n, d], [a, b]) => (n * b) / (d * a);
  const made = Array.from({length: count}, () => ({}));
  measures.forEach(({measure}, i) => {
    const first = Math.floor(ratio(multiply(length, [i, 1]), next)), last = Math.ceil(ratio(multiply(length, [i + 1, 1]), next)) - 1;
    for (const field of ["key", "repeatStart"]) if (measure[field] !== undefined) made[first][field] = measure[field];
    for (const field of ["barline", "repeatEnd", "break"]) if (measure[field] !== undefined) made[last][field] = measure[field];
  });
  made.forEach((value, k) => {
    const {ending} = measures[Math.min(measures.length - 1, Math.floor(ratio(multiply(next, [k, 1]), length)))].measure;
    if (ending) value.ending = ending;
  });
  return made;
}

// Changes the time signature and lets the music flow into new measures, up to
// the next signature. Measures with a length of their own stay as they are.
export function rebar(document, id, time) {
  const operations = [], next = timeLength(time);
  const apply = list => { document = applyOperations(document, list); operations.push(...list); };
  const region = ruledBy(document, id), old = timeLength(region[0].time);
  for (const context of region) for (const track of tracksOf(document))
    if (compare(contentEnd(eventsAt(document, context, track)), context.length) > 0) throw new Error(`measure ${context.number} is too full`);
  const runs = [[]];
  for (const context of region) if (context.measure.length) runs.push([]); else runs.at(-1).push(context);
  apply(timeOperation(document, id, time));
  if (compare(old, next) !== 0) for (const run of runs.filter(list => list.length)) {
    const total = multiply(old, [run.length, 1]);
    const count = Math.ceil((total[0] * next[1]) / (total[1] * next[0]));
    const {tracks, name, joined} = gather(document, run, old);
    const at = new Map(run.map((context, i) => [context.id, multiply(old, [i, 1])]));
    const inside = new Set(document.voices.filter(voice => at.has(voice.measure))
      .flatMap(voice => voice.events.flatMap(namesIn)));
    const touching = document.spans.filter(span => inside.has(span.from) || inside.has(span.to));
    const spans = touching.filter(span => !joined.has(span.id)).map(span => ({...span, from: name(span.from), to: name(span.to)}));
    const marks = (document.marks ?? []).filter(mark => at.has(mark.measure)), clefs = (document.clefs ?? []).filter(change => at.has(change.measure));
    apply([...touching.map(span => ({op: "remove", path: ["spans", "#" + span.id]})),
      ...document.voices.filter(voice => at.has(voice.measure)).map(voice => ({op: "remove", path: ["voices", "#" + voice.id]})),
      ...marks.map(mark => ({op: "remove", path: ["marks", "#" + mark.id]})), ...clefs.map(removeClef)]);

    // The measures themselves.
    const draft = new Draft(document), after = document.measures[contextOf(document, run.at(-1).id).index + 1]?.id ?? null;
    const values = newProperties(run, old, next, count);
    const names = values.map((value, k) => run[k]?.id ?? draft.newId("m"));
    values.forEach((value, k) => {
      if (!run[k]) { draft.apply({op: "insert", path: ["measures"], value: {id: names[k], ...value}, before: after}); return; }
      const {time: own} = draft.document.measures.find(measure => measure.id === names[k]);
      draft.apply({op: "set", path: measurePath(names[k]), value: {id: names[k], ...(own && {time: own}), ...value}});
    });
    draft.apply(...run.slice(count).map(context => ({op: "remove", path: measurePath(context.id)})));
    apply(draft.operations);

    const isInside = span => inside.has(span.from) && inside.has(span.to);
    let heads = new Map(), tails = new Map();
    if (tracks.length) {
      const pasted = pasteNotes(document, {measure: names[0], staff: staffList(document)[0].id, onset: ZERO},
        {length: total, tracks, spans: spans.filter(isInside), marks: []});
      ({heads, tails} = pasted);
      apply(pasted.operations);
    }
    const list = (field, value) => apply([document[field] ? {op: "insert", path: [field], value} : {op: "set", path: [field], value: [value]}]);
    // Ties and slurs from or to the music around. Pasting may have taken their ids.
    for (const span of spans.filter(span => !isInside(span))) {
      const [from, to] = span.type === "tie" ? [tails, heads] : [heads, tails];
      list("spans", {...span, id: nextId(document, "x"), from: from.get(span.from) ?? span.from, to: to.get(span.to) ?? span.to});
    }
    const place = ({measure, onset}, isEnd = false) => {
      const moment = add(at.get(measure), onset), at0 = (moment[0] * next[1]) / (moment[1] * next[0]);
      const k = Math.max(0, Math.min(count - 1, isEnd ? Math.ceil(at0) - 1 : Math.floor(at0)));
      return {measure: names[k], onset: subtract(moment, multiply(next, [k, 1]))};
    };
    const until = mark => mark.until && at.has(mark.until.measure) && {until: place(mark.until, true)};
    for (const mark of marks) list("marks", {...mark, ...place(mark), ...until(mark)});
    for (const mark of (document.marks ?? []).filter(mark => mark.until && !marks.some(({id}) => id === mark.id)))
      if (at.has(mark.until.measure)) apply([{op: "set", path: ["marks", "#" + mark.id, "until"], value: until(mark).until}]);
    for (const change of clefs) list("clefs", {...change, ...place(change)});
  }
  return operations;
}
