// Copying and pasting whole measures. No browser access: the page only carries
// text.
//
// What is copied is a small score of its own, with the clef, key and time that
// hold at its start, so that the checks of a file also hold for the clipboard.
import {createDocument, parseDocument, serializeDocument} from "../model/document.js";
import {subtract} from "../model/fraction.js";
import {clefFinder, measureContexts, namesIn, staffList} from "../model/music.js";
import {copyNotes, pasteNotes} from "./clipboard.js";
import {clearMeasures, insertClef, removeTiesOver} from "./measures.js";
import {contextOf, Draft, tupletNames} from "./notes.js";

const FORMAT = "grafite.mezzoforte.measures", VERSION = 1;
const ZERO = [0, 1];
const PART = "p1";

// Copies neighbouring measures in all staves, named by their ids.
export function copyMeasures(document, ids) {
  const wanted = new Set(ids), contexts = measureContexts(document).filter(({id}) => wanted.has(id));
  const [first] = contexts, last = contexts.at(-1), clefs = clefFinder(document);
  const voices = document.voices.filter(voice => wanted.has(voice.measure));
  const names = new Set(voices.flatMap(voice => voice.events.flatMap(namesIn)));
  const copy = {...createDocument(),
    parts: [{id: PART, name: "", staves: staffList(document).map(({id}) => ({id, clef: clefs.at(first.id, id, ZERO)}))}],
    // Breaks and the end of the piece belong to the place, not to the music.
    measures: contexts.map(({measure: {break: _, barline, ...measure}}) => ({...measure, ...(barline && barline !== "final" && {barline})})),
    voices, spans: document.spans.filter(span => names.has(span.from) && names.has(span.to)),
    clefs: (document.clefs ?? []).filter(change => wanted.has(change.measure) && !(change.measure === first.id && change.onset[0] === 0)),
    marks: (document.marks ?? []).filter(mark => wanted.has(mark.measure))
      .map(mark => mark.until && !wanted.has(mark.until.measure) ? {...mark, until: {measure: last.id, onset: last.length}} : mark)};
  Object.assign(copy.measures[0], {time: first.time, key: first.key});
  return copy;
}

export const serializeMeasures = copy => JSON.stringify({format: FORMAT, version: VERSION, score: JSON.parse(serializeDocument(copy))});

// The copied measures in a text, or null when the text is something else.
export function parseMeasures(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (value?.format !== FORMAT) return null;
  if (value.version !== VERSION) throw new Error("these measures come from another version of Mezzoforte");
  let score = null;
  try { score = parseDocument(JSON.stringify(value.score)); } catch { /* not even a score */ }
  if (!score?.measures.length) throw new Error("the copied measures are damaged");
  return score;
}

// The staff of the score for each staff of the copy: from `staff` down, or all
// of them when they are as many.
function matchStaves(document, staff, copy) {
  const staves = staffList(document).map(({id}) => id), copied = staffList(copy).map(({id}) => id);
  const top = staves.length === copied.length ? 0 : Math.max(0, staves.indexOf(staff));
  if (top + copied.length > staves.length) throw new Error(`these measures need ${copied.length} staves, from this one down`);
  return new Map(copied.map((id, i) => [id, staves[top + i]]));
}

// Puts the copied measures before the measure `before`, or at the end when it is
// null. The music around keeps its clefs, key and time. Returns the operations
// and the ids of the new measures.
export function insertMeasures(document, {before, staff}, copy) {
  const staves = matchStaves(document, staff, copy);
  const draft = new Draft(document), contexts = measureContexts(document), ours = measureContexts(copy);
  const index = before === null ? contexts.length : contextOf(document, before).index;
  const previous = contexts[index - 1], next = contexts[index];
  const clefsAfter = next && new Map(staffList(document).map(({id}) => [id, clefFinder(document).at(next.id, id, ZERO)]));
  const put = (field, value) => draft.apply(draft.document[field] ? {op: "insert", path: [field], value} : {op: "set", path: [field], value: [value]});
  removeTiesOver(draft, index);

  const names = new Map(), rename = (id, prefix) => { names.set(id, draft.newId(prefix)); return names.get(id); };
  // Inside a first or second ending the new measures belong to it.
  const ending = next && String(previous?.measure.ending) === String(next.measure.ending) ? next.measure.ending : null;
  const hasEndings = copy.measures.some(measure => measure.ending);
  for (const [i, {time, key, ...measure}] of copy.measures.entries()) {
    const holds = i === 0 && previous ? previous : {};
    draft.apply({op: "insert", path: ["measures"], before, value: {...measure, id: rename(measure.id, "m"),
      ...(time && holds.time?.join() !== time.join() && {time}), ...(key !== undefined && holds.key !== key && {key}),
      ...(ending && !hasEndings && {ending})}});
  }
  // The measure that follows keeps its signatures, written only where they change.
  if (next) for (const field of ["time", "key"]) {
    const changes = String(ours.at(-1)[field]) !== String(next[field]), path = ["measures", "#" + next.id, field];
    if (changes) draft.apply({op: "set", path, value: next[field]});
    else if (next.measure[field] !== undefined) draft.apply({op: "remove", path});
  }

  const start = names.get(copy.measures[0].id);
  for (const {id, clef} of staffList(copy)) {
    const target = staves.get(id), {part, clef: own} = staffList(document).find(item => item.id === target);
    if (!previous) { if (own !== clef) draft.apply({op: "set", path: ["parts", "#" + part.id, "staves", "#" + target, "clef"], value: clef}); }
    else if (clefFinder(draft.document).at(start, target, ZERO) !== clef) draft.apply(...insertClef(draft, {measure: start, staff: target, onset: ZERO}, clef));
  }
  for (const change of copy.clefs ?? []) draft.apply(...insertClef(draft, {measure: names.get(change.measure), staff: staves.get(change.staff), onset: change.onset}, change.clef));
  for (const [id, clef] of clefsAfter ?? [])
    if (clefFinder(draft.document).at(next.id, id, ZERO) !== clef) draft.apply(...insertClef(draft, {measure: next.id, staff: id, onset: ZERO}, clef));

  const tuplets = tupletNames(document);
  for (const voice of copy.voices) {
    const groups = new Map();
    const noteNames = notes => notes.map(note => ({...note, id: rename(note.id, "n")}));
    const graces = list => list.map(small => ({...small, id: rename(small.id, "e"), notes: noteNames(small.notes)}));
    const events = voice.events.map(event => {
      if (event.tuplet && !groups.has(event.tuplet)) groups.set(event.tuplet, tuplets());
      return {...event, id: rename(event.id, "e"), ...(event.tuplet && {tuplet: groups.get(event.tuplet)}), ...(event.notes && {notes: noteNames(event.notes)}),
        ...(event.grace && {grace: graces(event.grace)}), ...(event.after && {after: graces(event.after)})};
    });
    put("voices", {...voice, id: draft.newId("v"), measure: names.get(voice.measure), staff: staves.get(voice.staff), events});
  }
  for (const span of copy.spans) put("spans", {...span, id: draft.newId("x"), from: names.get(span.from), to: names.get(span.to)});
  for (const mark of copy.marks ?? []) put("marks", {...mark, id: draft.newId("k"), measure: names.get(mark.measure), staff: staves.get(mark.staff),
    ...(mark.until && {until: {...mark.until, measure: names.get(mark.until.measure)}})});
  return {operations: draft.operations, ids: copy.measures.map(measure => names.get(measure.id))};
}

// The music of measures in some staves as a stretch of notes, silence included.
export const copyStretch = (document, measures, staves) => {
  const wanted = new Set(staves), inside = new Set(measures);
  const ids = document.voices.filter(voice => inside.has(voice.measure) && wanted.has(voice.staff)).flatMap(voice => voice.events.map(event => event.id));
  return copyNotes(document, ids, {measures, staves});
};

// Writes the copied music over what is there, from the start of a measure on. The
// score keeps its barlines, clefs and signatures.
export function overwriteMeasures(document, {measure, staff}, copy) {
  const staves = matchStaves(document, staff, copy), draft = new Draft(document);
  const {fragment} = copyStretch(copy, copy.measures.map(({id}) => id), [...staves.keys()]);
  const covered = [];
  let left = fragment.length;
  for (const context of measure === null ? [] : measureContexts(document).slice(contextOf(document, measure).index)) {
    left = subtract(left, context.length);
    if (left[0] < 0) break;
    covered.push(context.id);
  }
  draft.apply(...clearMeasures(document, covered, [...staves.values()]));
  draft.apply(...pasteNotes(draft.document, {measure, staff: staves.values().next().value, onset: ZERO}, fragment).operations);
  const from = measure === null ? document.measures.length : contextOf(document, measure).index;
  // The measures that hold the music now.
  let rest = fragment.length;
  const ids = [];
  for (const context of measureContexts(draft.document).slice(from)) {
    if (rest[0] <= 0) break;
    ids.push(context.id);
    rest = subtract(rest, context.length);
  }
  return {operations: draft.operations, ids};
}
