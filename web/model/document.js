// The document holds only what the user decided. Everything that can be
// computed (positions, beams, line breaks) belongs to the layout.
import {add, isFraction, multiply, notated, compare} from "./fraction.js";

export const FORMAT = "grafite.mezzoforte";
export const VERSION = 3;

export const PAGE_SIZES = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4],
};
// Drawing order, from the bottom. The three music layers keep this order.
export const SYSTEM_LAYERS = ["background", "staves", "music", "annotations", "text"];
export const MUSIC_LAYERS = ["staves", "music", "annotations"];
export const CLEFS = ["G2", "F4", "C3", "C4", "percussion"];
export const BREAKS = ["system", "page"];
export const ORNAMENTS = ["trill", "short-trill", "mordent", "turn", "inverted-turn"];
// Signs over or under a note, from the closest to the farthest.
export const ARTICULATIONS = ["staccato", "tenuto", "accent", "marcato", ...ORNAMENTS, "fermata"];
// Lists of grace notes that an event may hold: before it and after it.
export const GRACES = ["grace", "after"];
// Hairpins are marks that also say when they end.
export const HAIRPINS = ["crescendo", "diminuendo"];
export const MARK_TYPES = ["dynamic", "direction", "chord", "tempo", ...HAIRPINS];
export const TEXT_ROLES = ["title", "subtitle", "composer", "lyricist", "copyright", "free"];

export function createDocument({size = "A4", landscape = false} = {}) {
  if (!Object.hasOwn(PAGE_SIZES, size)) throw new RangeError(`Unknown page size ${size}`);
  const [width, height] = landscape ? PAGE_SIZES[size].toReversed() : PAGE_SIZES[size];
  return {
    format: FORMAT,
    version: VERSION,
    page: {width, height, margins: {top: 20, right: 20, bottom: 20, left: 20}, blankPages: 1},
    style: {staffHeight: 7, staffDistance: 9, systemDistance: 11, headerGap: 8},
    layers: SYSTEM_LAYERS.map(id => ({id, visible: true, locked: false, export: true})),
    freeItems: [],
    parts: [{id: "p1", name: "", staves: [{id: "s1", clef: "G2"}]}],
    measures: [],
    voices: [],
    spans: [],
  };
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isNumber = Number.isFinite;

// Calls visit(object, path) for every object that carries an id.
export function forEachIdentified(value, visit, path = "") {
  if (Array.isArray(value))
    value.forEach((item, i) => forEachIdentified(item, visit, `${path}[${i}]`));
  else if (isObject(value)) {
    if ("id" in value) visit(value, path);
    for (const [key, child] of Object.entries(value))
      if (typeof child === "object") forEachIdentified(child, visit, path ? `${path}.${key}` : key);
  }
}

export function nextId(document, prefix) {
  let highest = 0;
  forEachIdentified(document, ({id}) => {
    if (typeof id !== "string" || !id.startsWith(prefix)) return;
    const tail = id.slice(prefix.length);
    if (/^\d{1,15}$/.test(tail)) highest = Math.max(highest, Number(tail));
  });
  return prefix + (highest + 1);
}

// The time an event really takes, after its tuplet ratio. Null for a
// whole-measure rest, whose length depends on the measure.
export function soundingDuration(event) {
  if (event.rest === "measure") return null;
  return event.ratio ? multiply(event.dur, event.ratio) : event.dur;
}

// Returns a list of {path, message}; an empty list means a valid document.
// Incomplete or overfull measures are a musical state, not a format error.
export function validateDocument(doc) {
  const errors = [];
  const check = (condition, path, message) => {
    if (!condition) errors.push({path, message});
    return Boolean(condition);
  };
  const list = (value, path) =>
    check(Array.isArray(value), path, "must be a list") ? value : [];
  const objects = (value, path) => list(value, path).map((item, i) => [item, `${path}[${i}]`])
    .filter(([item, at]) => check(isObject(item), at, "must be an object"));

  if (!check(isObject(doc), "", "must be an object")) return errors;
  if (!check(doc.format === FORMAT, "format", `must be "${FORMAT}"`) ||
      !check(doc.version === VERSION, "version", `must be ${VERSION}`)) return errors;

  const ids = new Set();
  forEachIdentified(doc, ({id}, path) => {
    if (!check(typeof id === "string" && /^[A-Za-z][\w-]{0,63}$/.test(id), path, "invalid id")) return;
    check(!ids.has(id), path, `duplicate id "${id}"`);
    ids.add(id);
  });

  const {page, style} = doc;
  if (check(isObject(page), "page", "must be an object")) {
    for (const key of ["width", "height"])
      check(isNumber(page[key]) && page[key] >= 50 && page[key] <= 2000, `page.${key}`,
        "must be between 50 and 2000 mm");
    check(Number.isInteger(page.blankPages) && page.blankPages >= 1 && page.blankPages <= 500,
      "page.blankPages", "must be an integer between 1 and 500");
    check([undefined, true, false].includes(page.blankStaves), "page.blankStaves", "must be true or false");
    const m = page.margins;
    if (check(isObject(m), "page.margins", "must be an object")) {
      let usable = true;
      for (const side of ["top", "right", "bottom", "left"])
        usable = check(isNumber(m[side]) && m[side] >= 0, `page.margins.${side}`,
          "must be zero or more") && usable;
      if (usable) {
        check(page.width - m.left - m.right >= 20, "page.margins", "leave less than 20 mm of width");
        check(page.height - m.top - m.bottom >= 20, "page.margins", "leave less than 20 mm of height");
      }
    }
  }
  if (check(isObject(style), "style", "must be an object")) {
    check(isNumber(style.staffHeight) && style.staffHeight >= 2 && style.staffHeight <= 40,
      "style.staffHeight", "must be between 2 and 40 mm");
    for (const key of ["staffDistance", "systemDistance", "headerGap"])
      check(isNumber(style[key]) && style[key] >= 0 && style[key] <= 200, `style.${key}`,
        "must be between 0 and 200 mm");
  }

  check([undefined, true, false].includes(style?.multiRests), "style.multiRests", "must be true or false");
  check([undefined, "none", "first", "all"].includes(style?.partNames), "style.partNames", 'must be "none", "first" or "all"');

  const isLabel = (value, longest) => typeof value === "string" && value.trim() !== "" && value.length <= longest;
  const checkOffset = (item, path) => check(item.offset === undefined ||
    (isObject(item.offset) && isNumber(item.offset.dx) && isNumber(item.offset.dy)), `${path}.offset`, "dx and dy must be numbers");

  const layerIds = [];
  for (const [layer, path] of objects(doc.layers, "layers")) {
    check(typeof layer.id === "string", path, "needs an id");
    layerIds.push(layer.id);
    check(layer.name === undefined || (typeof layer.name === "string" && layer.name.trim() !== "" &&
      layer.name.length <= 100), `${path}.name`, "must be 1 to 100 characters");
    for (const flag of ["visible", "locked", "export"])
      check(typeof layer[flag] === "boolean", `${path}.${flag}`, "must be true or false");
  }
  for (const id of SYSTEM_LAYERS) check(layerIds.includes(id), "layers", `missing layer "${id}"`);
  check(layerIds.filter(id => MUSIC_LAYERS.includes(id)).join() === MUSIC_LAYERS.join(),
    "layers", "music layers must keep their order");

  for (const [item, path] of objects(doc.freeItems, "freeItems")) {
    check(typeof item.id === "string", path, "needs an id");
    check(layerIds.includes(item.layer) && !MUSIC_LAYERS.includes(item.layer),
      `${path}.layer`, "must name a layer for free items");
    check((Number.isInteger(item.page) && item.page >= 1) || ["all", "all-but-first"].includes(item.page),
      `${path}.page`, 'must be a page number, "all" or "all-but-first"');
    if (check(isObject(item.anchor), `${path}.anchor`, "must be an object")) {
      const {h, v, dx, dy} = item.anchor;
      check(["margin-left", "center", "margin-right"].includes(h), `${path}.anchor.h`, "unknown reference");
      check(["margin-top", "margin-bottom"].includes(v), `${path}.anchor.v`, "unknown reference");
      check(isNumber(dx) && isNumber(dy), `${path}.anchor`, "dx and dy must be numbers");
    }
    if (!check(item.type === "text", `${path}.type`, "unknown type")) continue;
    check(TEXT_ROLES.includes(item.role), `${path}.role`, "unknown role");
    check(typeof item.text === "string", `${path}.text`, "must be text");
    check(isObject(item.font) && isNumber(item.font.size) && item.font.size >= 2 && item.font.size <= 400,
      `${path}.font.size`, "must be between 2 and 400 pt");
    for (const flag of ["bold", "italic"])
      check([undefined, true, false].includes(item.font?.[flag]), `${path}.font.${flag}`,
        "must be true or false");
  }

  const staffIds = new Set();
  const parts = objects(doc.parts, "parts");
  check(parts.length > 0, "parts", "needs at least one part");
  for (const [part, path] of parts) {
    check(typeof part.id === "string", path, "needs an id");
    check(typeof part.name === "string", `${path}.name`, "must be text");
    check(part.shortName === undefined || typeof part.shortName === "string", `${path}.shortName`, "must be text");
    const staves = objects(part.staves, `${path}.staves`);
    check(staves.length > 0, `${path}.staves`, "needs at least one staff");
    for (const [staff, at] of staves) {
      check(typeof staff.id === "string", at, "needs an id");
      check(CLEFS.includes(staff.clef), `${at}.clef`, "unknown clef");
      staffIds.add(staff.id);
    }
  }

  // Brackets that join neighbouring parts.
  if (doc.groups !== undefined) {
    const order = parts.map(([part]) => part.id);
    for (const [group, path] of objects(doc.groups, "groups")) {
      check(typeof group.id === "string", path, "needs an id");
      const from = order.indexOf(group.from), to = order.indexOf(group.to);
      check(from >= 0 && to > from, path, "must go from one part to a later one");
      check(typeof group.barlines === "boolean", `${path}.barlines`, "must be true or false");
    }
  }

  const measureIds = new Set();
  objects(doc.measures, "measures").forEach(([measure, path], i) => {
    check(typeof measure.id === "string", path, "needs an id");
    measureIds.add(measure.id);
    if (i === 0) check(measure.time !== undefined, `${path}.time`, "the first measure needs a time signature");
    if (measure.time !== undefined)
      check(Array.isArray(measure.time) && measure.time.length === 2 &&
        Number.isInteger(measure.time[0]) && measure.time[0] >= 1 && measure.time[0] <= 99 &&
        [1, 2, 4, 8, 16, 32, 64].includes(measure.time[1]), `${path}.time`, "invalid time signature");
    if (measure.length !== undefined)
      check(isFraction(measure.length) && compare(measure.length, [0, 1]) > 0, `${path}.length`,
        "must be a positive, reduced fraction");
    if (measure.barline !== undefined)
      check(["single", "double", "final"].includes(measure.barline), `${path}.barline`, "unknown barline");
    if (measure.key !== undefined)
      check(Number.isInteger(measure.key) && Math.abs(measure.key) <= 7, `${path}.key`,
        "must be between -7 (flats) and 7 (sharps)");
    check([undefined, true, false].includes(measure.repeatStart), `${path}.repeatStart`, "must be true or false");
    check(measure.repeatEnd === undefined || (Number.isInteger(measure.repeatEnd) && measure.repeatEnd >= 2 && measure.repeatEnd <= 99),
      `${path}.repeatEnd`, "must be between 2 and 99 times");
    const {ending} = measure;
    check(ending === undefined || (Array.isArray(ending) && ending.length > 0 && ending.every((value, at) =>
      Number.isInteger(value) && value >= 1 && value <= 99 && (at === 0 || value > ending[at - 1]))), `${path}.ending`,
      "must list numbers from 1 to 99 in order");
    check(measure.break === undefined || BREAKS.includes(measure.break), `${path}.break`, 'must be "system" or "page"');
  });

  const places = new Set();
  for (const [change, path] of doc.clefs === undefined ? [] : objects(doc.clefs, "clefs")) {
    check(typeof change.id === "string", path, "needs an id");
    check(measureIds.has(change.measure), `${path}.measure`, "unknown measure");
    check(staffIds.has(change.staff), `${path}.staff`, "unknown staff");
    check(CLEFS.includes(change.clef), `${path}.clef`, "unknown clef");
    if (!check(isFraction(change.onset) && compare(change.onset, [0, 1]) >= 0, `${path}.onset`, "must be a reduced fraction, zero or more")) continue;
    const place = JSON.stringify([change.measure, change.staff, change.onset]);
    check(!places.has(place), path, "there is already a clef at this moment");
    places.add(place);
  }

  const measureOrder = new Map([...measureIds].map((id, i) => [id, i]));
  const spanTargets = new Set();
  const tuplets = new Set();
  const slots = new Set();
  const checkNotes = (event, at) => {
    const notes = objects(event.notes, `${at}.notes`);
    check(notes.length > 0, `${at}.notes`, "needs at least one note");
    for (const [note, on] of notes) {
      check(typeof note.id === "string", on, "needs an id");
      spanTargets.add(note.id);
      check(note.fingering === undefined || isLabel(note.fingering, 5), `${on}.fingering`, "must be 1 to 5 characters");
      check(/^[A-G]$/.test(note.step), `${on}.step`, "must be a letter from A to G");
      check(Number.isInteger(note.alter) && Math.abs(note.alter) <= 2, `${on}.alter`,
        "must be between -2 and 2");
      check(Number.isInteger(note.octave) && note.octave >= 0 && note.octave <= 9, `${on}.octave`,
        "must be between 0 and 9");
    }
  };
  for (const [voice, path] of objects(doc.voices, "voices")) {
    check(typeof voice.id === "string", path, "needs an id");
    check(measureIds.has(voice.measure), `${path}.measure`, "unknown measure");
    check(staffIds.has(voice.staff), `${path}.staff`, "unknown staff");
    check(Number.isInteger(voice.voice) && voice.voice >= 1 && voice.voice <= 4, `${path}.voice`,
      "must be between 1 and 4");
    const slot = JSON.stringify([voice.measure, voice.staff, voice.voice]);
    check(!slots.has(slot), path, "this voice already exists in this measure and staff");
    slots.add(slot);
    for (const [event, at] of objects(voice.events, `${path}.events`)) {
      check(typeof event.id === "string", at, "needs an id");
      spanTargets.add(event.id);
      if (event.rest === "measure")
        check(event.dur === undefined, `${at}.dur`, "a whole-measure rest has no duration");
      else
        check(isFraction(event.dur) && notated(event.dur), `${at}.dur`, "is not a writable duration");
      if (event.ratio !== undefined)
        check(isFraction(event.ratio) && compare(event.ratio, [0, 1]) > 0, `${at}.ratio`,
          "must be a positive, reduced fraction");
      if (event.count !== undefined)
        check(Number.isInteger(event.count) && event.count >= 2 && event.count <= 99 && event.tuplet !== undefined,
          `${at}.count`, "must be between 2 and 99, inside a tuplet");
      if (event.tuplet !== undefined) {
        check(typeof event.tuplet === "string" && event.tuplet !== "" && event.ratio !== undefined, `${at}.tuplet`,
          "must be a name and needs a ratio");
        const previous = voice.events[voice.events.indexOf(event) - 1];
        if (previous?.tuplet === event.tuplet)
          check(String(previous.ratio) === String(event.ratio), `${at}.ratio`, "must be the same in the whole tuplet");
        else {
          check(!tuplets.has(event.tuplet), `${at}.tuplet`, "a tuplet cannot be interrupted");
          tuplets.add(event.tuplet);
        }
      }
      if (event.articulations !== undefined)
        check(Array.isArray(event.articulations) && event.articulations.every(name => ARTICULATIONS.includes(name)) &&
          new Set(event.articulations).size === event.articulations.length, `${at}.articulations`, "must be a list of different articulations");
      if (event.lyrics !== undefined) {
        const verses = new Set();
        for (const [lyric, on] of objects(event.lyrics, `${at}.lyrics`)) {
          check(Number.isInteger(lyric.verse) && lyric.verse >= 1 && lyric.verse <= 20 && !verses.has(lyric.verse), `${on}.verse`,
            "must be a different number from 1 to 20");
          verses.add(lyric.verse);
          check(isLabel(lyric.text, 100), `${on}.text`, "must be 1 to 100 characters");
          for (const flag of ["hyphen", "extend"])
            check([undefined, true, false].includes(lyric[flag]), `${on}.${flag}`, "must be true or false");
        }
      }
      if (event.rest !== undefined) {
        check(event.rest === true || event.rest === "measure", `${at}.rest`, 'must be true or "measure"');
        for (const field of ["notes", "trillLine", "tremolo", ...GRACES]) check(event[field] === undefined, `${at}.${field}`, "does not belong to a rest");
        check([undefined, true, false].includes(event.hidden), `${at}.hidden`, "must be true or false");
        continue;
      }
      checkNotes(event, at);
      check([undefined, true, false].includes(event.trillLine), `${at}.trillLine`, "must be true or false");
      check(event.tremolo === undefined || (Number.isInteger(event.tremolo) && event.tremolo >= 1 && event.tremolo <= 4), `${at}.tremolo`, "must be between 1 and 4 strokes");
      for (const list of GRACES) for (const [small, on] of event[list] === undefined ? [] : objects(event[list], `${at}.${list}`)) {
        check(typeof small.id === "string", on, "needs an id");
        spanTargets.add(small.id);
        check(isFraction(small.dur) && notated(small.dur), `${on}.dur`, "is not a writable duration");
        check([undefined, true, false].includes(small.slash), `${on}.slash`, "must be true or false");
        checkNotes(small, on);
      }
    }
  }
  for (const [span, path] of objects(doc.spans, "spans")) {
    check(typeof span.id === "string", path, "needs an id");
    check(["tie", "slur"].includes(span.type), `${path}.type`, "unknown type");
    for (const end of ["from", "to"])
      check(spanTargets.has(span[end]), `${path}.${end}`, "unknown event or note");
    check([undefined, "up", "down"].includes(span.side), `${path}.side`, 'must be "up" or "down"');
    checkOffset(span, path);
  }
  for (const [mark, path] of doc.marks === undefined ? [] : objects(doc.marks, "marks")) {
    check(typeof mark.id === "string", path, "needs an id");
    check(measureIds.has(mark.measure), `${path}.measure`, "unknown measure");
    check(staffIds.has(mark.staff), `${path}.staff`, "unknown staff");
    check(isFraction(mark.onset) && compare(mark.onset, [0, 1]) >= 0, `${path}.onset`, "must be a reduced fraction, zero or more");
    checkOffset(mark, path);
    if (!check(MARK_TYPES.includes(mark.type), `${path}.type`, "unknown type")) continue;
    if (HAIRPINS.includes(mark.type)) {
      const {until} = mark;
      if (!check(isObject(until) && measureIds.has(until?.measure) && isFraction(until.onset), `${path}.until`, "must be a moment: a measure and an onset")) continue;
      const [from, to] = [mark, until].map(({measure}) => measureOrder.get(measure));
      check(isFraction(mark.onset) && (to > from || (to === from && compare(until.onset, mark.onset) > 0)), `${path}.until`, "must come after the start");
    } else if (mark.type === "dynamic") check(/^[pmfsrz]{1,6}$/.test(mark.text), `${path}.text`, "must use the letters p, m, f, s, r and z");
    else if (mark.type !== "tempo") check(isLabel(mark.text, 200), `${path}.text`, "must be 1 to 200 characters");
    else {
      const metronome = mark.beat !== undefined || mark.bpm !== undefined;
      check(mark.text === undefined || isLabel(mark.text, 200), `${path}.text`, "must be 1 to 200 characters");
      check(metronome || mark.text !== undefined, path, "needs a text or a metronome mark");
      if (metronome) check(isFraction(mark.beat) && notated(mark.beat) && isNumber(mark.bpm) && mark.bpm > 0 && mark.bpm <= 1000, path,
        "needs a beat and a number of beats per minute up to 1000");
    }
  }
  return errors;
}

export class DocumentError extends Error {
  constructor(errors) {
    super(errors.slice(0, 5).map(e => `${e.path || "document"}: ${e.message}`).join("\n"));
    this.name = "DocumentError";
    this.errors = errors;
  }
}

// Up to version 2 a hairpin was a span from one event to another. It becomes a
// mark from the start of the first to the end of the second.
function hairpinsToMarks(doc) {
  const isHairpin = span => HAIRPINS.includes(span?.type);
  if (!Array.isArray(doc.spans) || !doc.spans.some(isHairpin) || !Array.isArray(doc.voices)) return doc;
  const places = new Map();
  for (const voice of doc.voices) {
    let onset = [0, 1];
    for (const event of Array.isArray(voice?.events) ? voice.events : []) {
      if (!isObject(event) || !isFraction(event.dur) || (event.ratio !== undefined && !isFraction(event.ratio))) continue;
      const end = add(onset, soundingDuration(event));
      for (const {id} of [event, ...Array.isArray(event.notes) ? event.notes.filter(isObject) : []]) places.set(id, {voice, onset, end});
      onset = end;
    }
  }
  const marks = doc.spans.filter(isHairpin).flatMap(({id, type, from, to, offset}) => {
    const a = places.get(from), b = places.get(to);
    return a && b ? [{id, type, measure: a.voice.measure, staff: a.voice.staff, onset: a.onset, until: {measure: b.voice.measure, onset: b.end}, ...(offset && {offset})}] : [];
  });
  return {...doc, spans: doc.spans.filter(span => !isHairpin(span)), marks: [...Array.isArray(doc.marks) ? doc.marks : [], ...marks]};
}

// MIGRATIONS[n] turns a version n document into version n + 1.
const MIGRATIONS = {
  // Version 2 adds repeats, endings, clef changes and breaks. Older code would
  // ignore them, so the number changed; the old fields did not.
  1: doc => ({...doc, version: 2}),
  2: doc => ({...hairpinsToMarks(doc), version: 3}),
};

export function parseDocument(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new DocumentError([{path: "", message: "is not valid JSON"}]);
  }
  if (doc?.format === FORMAT && doc.version > VERSION)
    throw new DocumentError([{path: "version", message: "comes from a newer Mezzoforte"}]);
  while (doc?.format === FORMAT && Object.hasOwn(MIGRATIONS, doc.version))
    doc = MIGRATIONS[doc.version](doc);
  const errors = validateDocument(doc);
  if (errors.length) throw new DocumentError(errors);
  return doc;
}

export const serializeDocument = doc => JSON.stringify(doc, null, 2) + "\n";
