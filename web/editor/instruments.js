// Adding, removing and moving instruments, also in a score with notes. No
// browser access.
import {namesIn} from "../model/music.js";
import {Draft, removeSpans} from "./notes.js";

// [name, short name, clefs]. Notes are always the written ones.
export const FAMILIES = {
  Voices: [["Voice", "", ["G2"]], ["Soprano", "S", ["G2"]], ["Alto", "A", ["G2"]], ["Tenor", "T", ["G2"]], ["Bass", "B", ["F4"]]],
  Keyboards: [["Piano", "Pno.", ["G2", "F4"]], ["Harpsichord", "Hpsd.", ["G2", "F4"]], ["Organ", "Org.", ["G2", "F4"]], ["Harp", "Hp.", ["G2", "F4"]]],
  Strings: [["Violin", "Vln.", ["G2"]], ["Viola", "Vla.", ["C3"]], ["Cello", "Vc.", ["F4"]], ["Double bass", "Db.", ["F4"]], ["Guitar", "Gtr.", ["G2"]]],
  Woodwinds: [["Flute", "Fl.", ["G2"]], ["Oboe", "Ob.", ["G2"]], ["Clarinet", "Cl.", ["G2"]], ["Saxophone", "Sax.", ["G2"]], ["Bassoon", "Bsn.", ["F4"]], ["Recorder", "Rec.", ["G2"]]],
  Brass: [["Horn", "Hn.", ["G2"]], ["Trumpet", "Tpt.", ["G2"]], ["Trombone", "Tbn.", ["F4"]], ["Tuba", "Tba.", ["F4"]]],
  Other: [["Percussion", "Perc.", ["percussion"]], ["Treble staff", "", ["G2"]], ["Bass staff", "", ["F4"]]],
};

// From the top of a score to its foot, as in chamber music.
const ORDER = ["Woodwinds", "Brass", "Other", "Voices", "Strings", "Keyboards"];
const rankOf = name => ORDER.findIndex(family => FAMILIES[family].some(([known]) => name.startsWith(known)));

// The new instrument goes to its usual place among the ones that are there.
export function addInstrument(document, [name, shortName, clefs]) {
  const draft = new Draft(document), rank = rankOf(name);
  const before = document.parts.find(part => rankOf(part.name) > rank)?.id ?? null;
  const taken = new Set(document.parts.map(part => part.name));
  let number = 1;
  while (taken.has(number > 1 ? `${name} ${number}` : name)) number++;
  const suffix = number > 1 ? ` ${number}` : "";
  const top = document.parts[0].id;
  draft.apply({op: "insert", path: ["parts"], before, value: {id: draft.newId("p"), name: name + suffix, ...(shortName && {shortName: shortName + suffix}),
    staves: clefs.map(clef => ({id: draft.newId("s"), clef}))}});
  if (before === top) raiseTempo(draft, document.parts[0].staves[0].id);
  if ((document.style.partNames ?? "none") === "none") draft.apply({op: "set", path: ["style", "partNames"], value: "first"});
  return draft.operations;
}

// Takes an instrument away with its music.
export function removeInstrument(document, id) {
  if (document.parts.length === 1) throw new Error("a score needs at least one instrument");
  const draft = new Draft(document), staves = new Set(document.parts.find(part => part.id === id).staves.map(staff => staff.id));
  const voices = document.voices.filter(voice => staves.has(voice.staff));
  setBrackets(draft, inside => { inside.delete(id); }, document.parts.map(part => part.id).filter(name => name !== id));
  if (document.parts[0].id === id) raiseTempo(draft, document.parts[0].staves[0].id, document.parts[1].staves[0].id);
  removeSpans(draft, new Set(voices.flatMap(voice => voice.events.flatMap(namesIn))));
  const own = name => (draft.document[name] ?? []).filter(item => staves.has(item.staff));
  for (const name of ["voices", "marks", "clefs"]) draft.apply(...own(name).map(item => ({op: "remove", path: [name, "#" + item.id]})));
  draft.apply({op: "remove", path: ["parts", "#" + id]});
  return draft.operations;
}

// Up (-1) or down (1) by one instrument.
export function moveInstrument(document, id, step) {
  const order = document.parts.map(part => part.id), from = order.indexOf(id), to = from + step;
  if (to < 0 || to >= order.length) return [];
  const draft = new Draft(document), next = order.with(from, order[to]).with(to, id);
  // Inside a bracket two instruments change place. Passing its edge, one leaves
  // it, or enters it if it ends up between two others.
  setBrackets(draft, inside => {
    if (inside.has(id) && !inside.has(order[to])) inside.delete(id);
    else if (inside.has(next[to - 1]) && inside.has(next[to + 1])) inside.add(id);
  }, next);
  draft.apply({op: "set", path: ["parts"], value: next.map(name => document.parts.find(part => part.id === name))});
  raiseTempo(draft, document.parts[0].staves[0].id);
  return draft.operations;
}

// Whether a bracket joins an instrument with the next one, and changing it.
const spanOf = (order, group) => [order.indexOf(group.from), order.indexOf(group.to)];
const joining = (document, at) => {
  const order = document.parts.map(part => part.id);
  return (document.groups ?? []).filter(group => { const [from, to] = spanOf(order, group); return from <= at && to > at; });
};
export const isBracketed = (document, id) => joining(document, document.parts.findIndex(part => part.id === id)).length > 0;
export function toggleBracket(document, id) {
  const order = document.parts.map(part => part.id), at = order.indexOf(id), draft = new Draft(document), groups = document.groups ?? [];
  const found = joining(document, at);
  let next;
  if (found.length) next = groups.flatMap(group => {
    if (!found.includes(group)) return [group];
    const [from, to] = spanOf(order, group);
    return [...(at > from ? [{...group, to: id}] : []), ...(to > at + 1 ? [{...group, id: at > from ? draft.newId("g") : group.id, from: order[at + 1]}] : [])];
  });
  else {
    const above = groups.find(group => group.to === id), below = groups.find(group => group.from === order[at + 1]);
    const joined = {...(above ?? below ?? {id: draft.newId("g"), barlines: true}), from: above?.from ?? id, to: below?.to ?? order[at + 1]};
    next = [...groups.filter(group => group !== above && group !== below), joined];
  }
  draft.apply(next.length ? {op: "set", path: ["groups"], value: next} : {op: "remove", path: ["groups"]});
  return draft.operations;
}

// change(inside) alters the set of instruments that a bracket holds; `next` is
// the order they will have.
function setBrackets(draft, change, next) {
  const {parts, groups} = draft.document, order = parts.map(part => part.id);
  if (!groups) return;
  const result = groups.flatMap(group => {
    const [from, to] = spanOf(order, group), inside = new Set(order.slice(from, to + 1));
    change(inside);
    const members = next.filter(id => inside.has(id));
    return members.length > 1 ? [{...group, from: members[0], to: members.at(-1)}] : [];
  });
  // The brackets are checked only at the end, with the new order.
  draft.apply(result.length ? {op: "set", path: ["groups"], value: result} : {op: "remove", path: ["groups"]});
}

// Tempo marks belong to everybody: they go to the staff that is now the first.
function raiseTempo(draft, from, to = draft.document.parts[0].staves[0].id) {
  if (from === to) return;
  const tempo = (draft.document.marks ?? []).filter(mark => mark.type === "tempo"), at = mark => `${mark.measure} ${mark.onset}`;
  const taken = new Set(tempo.filter(mark => mark.staff === to).map(at));
  draft.apply(...tempo.filter(mark => mark.staff === from && !taken.has(at(mark))).map(mark => ({op: "set", path: ["marks", "#" + mark.id, "staff"], value: to})));
}
