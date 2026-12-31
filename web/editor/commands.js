// What the user can do to a document, as lists of operations. No browser
// access: every command can be tested in Node.
import {MUSIC_LAYERS, nextId} from "../model/document.js";
import {soundsOf} from "../model/music.js";
import {findSign, signIds} from "./signs.js";
import {placeText} from "../layout/free-items.js";

export const TEXT_PRESETS = {
  title: {label: "Title", h: "center", v: "margin-top", dy: 0, font: {size: 24, bold: true}},
  subtitle: {label: "Subtitle", h: "center", v: "margin-top", dy: 11, font: {size: 13, italic: true}},
  composer: {label: "Composer", h: "margin-right", v: "margin-top", dy: 18, font: {size: 11}},
  lyricist: {label: "Lyricist", h: "margin-left", v: "margin-top", dy: 18, font: {size: 11}},
  copyright: {label: "Copyright", h: "center", v: "margin-bottom", dy: 8, font: {size: 8}, page: "all"},
  free: {label: "Free text", h: "margin-left", v: "margin-top", dy: 0, font: {size: 12}},
};

const staff = clef => [clef];
export const ENSEMBLES = {
  single: {label: "Single staff", parts: [["", staff("G2")]]},
  piano: {label: "Piano", parts: [["Piano", ["G2", "F4"]]]},
  song: {label: "Voice and piano", parts: [["Voice", staff("G2")], ["Piano", ["G2", "F4"]]]},
  quartet: {label: "String quartet", parts: [["Violin I", staff("G2")], ["Violin II", staff("G2")],
    ["Viola", staff("C3")], ["Cello", staff("F4")]], bracket: {barlines: true}, staffHeight: 6},
  choir: {label: "Choir on two staves", parts: [["Soprano, Alto", staff("G2")], ["Tenor, Bass", staff("F4")]], bracket: {barlines: false}},
};

// Offsets are stored to a hundredth of a millimetre, which keeps files tidy.
const tidy = value => Math.round(value * 100) / 100 || 0;
const itemPath = (id, ...rest) => ["freeItems", "#" + id, ...rest];
export const findItem = (document, id) => document.freeItems.find(item => item.id === id);

// Ids that a click may select: texts, events and signs on visible, unlocked layers.
export function selectableIds(document) {
  const open = new Set(document.layers.filter(layer => layer.visible && !layer.locked).map(layer => layer.id));
  const ids = new Set(document.freeItems.filter(item => open.has(item.layer)).map(item => item.id));
  if (open.has("music")) for (const voice of document.voices) for (const event of voice.events) for (const {id} of soundsOf(event)) ids.add(id);
  for (const {id, layer} of signIds(document)) if (open.has(layer)) ids.add(id);
  return ids;
}
export const musicIsOpen = document => {
  const {visible, locked} = document.layers.find(layer => layer.id === "music");
  return visible && !locked;
};
// "text", "sign" or "note". Kinds are never selected together: their commands
// differ.
export const kindOf = (document, id) => findItem(document, id) ? "text" : findSign(document, id) ? "sign" : "note";

// A new item, not yet in the document. `at` places free text on a page.
export function newText(document, role, at = null) {
  const {h, v, dy, font, page = 1} = TEXT_PRESETS[role];
  const item = {id: nextId(document, "t"), type: "text", role, text: "", layer: "text", page,
    anchor: {h, v, dx: 0, dy}, font: {...font}};
  if (at) {
    const {margins} = document.page;
    item.page = at.page;
    item.anchor.dx = tidy(at.x - margins.left);
    item.anchor.dy = tidy(at.y - margins.top);
  }
  return item;
}

export const insertItem = item => [{op: "insert", path: ["freeItems"], value: item}];
export const deleteItems = ids => ids.map(id => ({op: "remove", path: itemPath(id)}));

// Sets one field, such as ["font", "size"], where it differs.
export function setItems(document, ids, field, value) {
  return ids.filter(id => field.reduce((node, key) => node?.[key], findItem(document, id)) !== value)
    .map(id => ({op: "set", path: itemPath(id, ...field), value}));
}

export function moveItems(document, ids, dx, dy, page = null) {
  return ids.flatMap(id => {
    const {anchor} = findItem(document, id);
    return [
      ...setItems(document, [id], ["anchor", "dx"], tidy(anchor.dx + dx)),
      ...setItems(document, [id], ["anchor", "dy"], tidy(anchor.dy + dy)),
      ...(page === null ? [] : setItems(document, [id], ["page"], page)),
    ];
  });
}

// Changes the reference of an anchor and keeps the text where it is.
export function reanchor(document, ids, change) {
  return ids.flatMap(id => {
    const item = findItem(document, id);
    const anchor = {...item.anchor, ...change};
    if (anchor.h === item.anchor.h && anchor.v === item.anchor.v) return [];
    const [x, y] = placeText(item, document.page).box;
    const [nx, ny] = placeText({...item, anchor}, document.page).box;
    return [{op: "set", path: itemPath(id, "anchor"),
      value: {...anchor, dx: tidy(anchor.dx + x - nx), dy: tidy(anchor.dy + y - ny)}}];
  });
}

export function setEnsemble(document, name) {
  if (document.voices.length) throw new Error("The ensemble cannot change once the score has notes");
  let staves = 0;
  const parts = ENSEMBLES[name].parts.map(([partName, clefs], i) => ({
    id: `p${i + 1}`, name: partName, staves: clefs.map(clef => ({id: `s${++staves}`, clef}))}));
  const {bracket} = ENSEMBLES[name];
  // Brackets and marks go first when they disappear with their parts.
  const kept = new Set(parts.flatMap(part => part.staves.map(item => item.id)));
  return [...(document.marks ?? []).filter(mark => !kept.has(mark.staff)).map(mark => ({op: "remove", path: ["marks", "#" + mark.id]})),
    ...(document.clefs ?? []).filter(change => !kept.has(change.staff)).map(change => ({op: "remove", path: ["clefs", "#" + change.id]})),
    ...(document.groups ? [{op: "remove", path: ["groups"]}] : []), {op: "set", path: ["parts"], value: parts},
    // More staves need a smaller size, unless the user chose one.
    ...(Object.values(ENSEMBLES).concat({}).some(ensemble => (ensemble.staffHeight ?? 7) === document.style.staffHeight)
      ? [{op: "set", path: ["style", "staffHeight"], value: ENSEMBLES[name].staffHeight ?? 7}] : []),
    ...(bracket ? [{op: "set", path: ["groups"], value: [{id: "g1", from: parts[0].id, to: parts.at(-1).id, ...bracket}]}] : [])];
}

const shape = parts => JSON.stringify(parts.map(part => part.staves.map(({clef}) => clef)));
export function ensembleOf(document) {
  const wanted = shape(document.parts);
  return Object.keys(ENSEMBLES).find(name =>
    JSON.stringify(ENSEMBLES[name].parts.map(([, clefs]) => clefs)) === wanted) ?? null;
}

export function addLayer(document) {
  const id = nextId(document, "layer");
  return [{op: "insert", path: ["layers"],
    value: {id, name: `Layer ${id.slice(5)}`, visible: true, locked: false, export: true}}];
}

// Items on a removed layer move to the text layer.
export function removeLayer(document, id) {
  const ids = document.freeItems.filter(item => item.layer === id).map(item => item.id);
  return [...setItems(document, ids, ["layer"], "text"), {op: "remove", path: ["layers", "#" + id]}];
}

// Moves a layer up (1) or down (-1). The music layers count as one block.
export function moveLayer(document, id, direction) {
  const isMusic = layer => MUSIC_LAYERS.includes(layer.id);
  const units = [];
  for (const layer of document.layers)
    if (!isMusic(layer)) units.push([layer]);
    else if (layer.id === MUSIC_LAYERS[0]) units.push(document.layers.filter(isMusic));
  const from = units.findIndex(unit => unit[0].id === id), to = from + direction;
  if (from < 0 || to < 0 || to >= units.length) return [];
  [units[from], units[to]] = [units[to], units[from]];
  return [{op: "set", path: ["layers"], value: units.flat()}];
}
