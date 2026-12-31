import {readFileSync} from "node:fs";
import {createDocument} from "../web/model/document.js";
import {fraction} from "../web/model/fraction.js";

export const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

export function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

// Repeatable random numbers, so that a failure can be reproduced.
export function randomSource(seed) {
  return limit => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % limit;
  };
}

export const textItem = (id, changes = {}) => ({
  id, type: "text", role: "free", text: "Text", layer: "text", page: 1,
  anchor: {h: "margin-left", v: "margin-top", dx: 0, dy: 0}, font: {size: 12}, ...changes});

const note = (id, step, octave, alter = 0) => ({id, step, alter, octave});

// Builds a one-staff score from short text: measures separated by "|", events
// such as "c#5/8." (dotted eighth), "bb4/4", "r/2", "R" (whole measure) and
// "c4+e4/2" (chord). "~" after an event ties it to the next one, and
// "{3:2 c5/8 d5/8 e5/8 }" is a tuplet. A measure may start with "key=-3" or
// "time=3/4".
export function score(source, {time = [4, 4], key = 0, clef = "G2"} = {}) {
  const document = createDocument();
  document.parts[0].staves[0].clef = clef;
  let events = 0, notes = 0, tuplets = 0, tying = null, tuplet = null;
  document.measures = [];
  source.split("|").map(text => text.trim().split(/\s+/).filter(Boolean)).forEach((words, i) => {
    const measure = {id: `m${i + 1}`, ...(i === 0 && {time, key})};
    const list = [];
    for (const word of words) {
      const setting = word.match(/^(key|time|length|barline)=(.+)$/);
      if (setting) {
        measure[setting[1]] = setting[1] === "key" ? Number(setting[2]) : setting[1] === "barline" ? setting[2] : setting[2].split("/").map(Number);
        continue;
      }
      if (word === "R") { list.push({id: `e${++events}`, rest: "measure"}); continue; }
      const start = word.match(/^\{(\d+):(\d+)$/);
      if (start) { tuplet = {tuplet: `u${++tuplets}`, count: Number(start[1]), ratio: fraction(Number(start[2]), Number(start[1]))}; continue; }
      if (word === "}") { tuplet = null; continue; }
      const [, pitches, value, dots, tie] = word.match(/^(.+)\/(\d+)(\.*)(~?)$/);
      const dur = [2 ** (dots.length + 1) - 1, value * 2 ** dots.length];
      const event = {id: `e${++events}`, dur, ...tuplet};
      if (pitches === "r") event.rest = true;
      else event.notes = pitches.split("+").map(pitch => {
        const [, step, sign, octave] = pitch.match(/^([a-g])(##|#|bb|b)?(\d)$/);
        return note(`n${++notes}`, step.toUpperCase(), Number(octave), {"##": 2, "#": 1, b: -1, bb: -2}[sign] ?? 0);
      });
      for (const from of tying ?? []) {
        const to = event.notes?.find(other => other.step + other.octave + other.alter === from.step + from.octave + from.alter);
        if (to) document.spans.push({id: `x${document.spans.length + 1}`, type: "tie", from: from.id, to: to.id});
      }
      tying = tie ? event.notes : null;
      list.push(event);
    }
    document.measures.push(measure);
    if (list.length) document.voices.push({id: `v${i + 1}`, measure: measure.id, staff: "s1", voice: 1, events: list});
  });
  return document;
}

// Two voices on one staff, each in the notation of score().
export function twoVoices(upper, lower, options) {
  const document = score(upper, options), second = score(lower, options);
  const rename = id => id.replace(/^([a-z])/, "$1b");
  for (const voice of second.voices)
    document.voices.push({...voice, id: rename(voice.id), voice: 2, events: voice.events.map(event => ({...event, id: rename(event.id),
      ...(event.tuplet && {tuplet: rename(event.tuplet)}),
      ...(event.notes && {notes: event.notes.map(item => ({...item, id: rename(item.id)}))})}))});
  document.spans.push(...second.spans.map(span => ({...span, id: rename(span.id), from: rename(span.from), to: rename(span.to)})));
  return document;
}

// A piano score: right hand on staff s1, left hand on staff s2.
export function pianoScore(right, left, options) {
  const document = twoVoices(right, left, options);
  document.parts = [{id: "p1", name: "Piano", staves: [{id: "s1", clef: "G2"}, {id: "s2", clef: "F4"}]}];
  for (const voice of document.voices) if (voice.voice === 2) Object.assign(voice, {staff: "s2", voice: 1});
  return document;
}

export function musicalDocument() {
  const document = createDocument();
  document.measures = [{id: "m1", time: [4, 4], key: 1}, {id: "m2"}];
  document.voices = [
    {id: "v1", measure: "m1", staff: "s1", voice: 1, events: [
      {id: "e1", dur: [1, 4], notes: [note("n1", "C", 5), note("n2", "E", 5)]},
      {id: "e2", dur: [1, 4], rest: true},
      {id: "e3", dur: [1, 2], notes: [note("n3", "F", 5, 1)]}]},
    {id: "v2", measure: "m2", staff: "s1", voice: 1, events: [{id: "e4", rest: "measure"}]},
  ];
  document.spans = [{id: "x1", type: "slur", from: "e1", to: "e3"}];
  return document;
}

// Gives some of the notes grace notes, ornaments and tremolos.
export function decorate(document, random, odds = 4) {
  let count = 0;
  const pitches = () => ["C", "E", "G"].filter((_, i) => !i || !random(3)).map(step => note(`gn${++count}`, step, 4 + random(2), random(3) - 1))
    .sort((a, b) => a.octave - b.octave || "CEG".indexOf(a.step) - "CEG".indexOf(b.step));
  const row = () => Array.from({length: 1 + random(3)}, () => ({id: `ge${++count}`, dur: [1, [4, 8, 16, 32][random(4)]], ...(!random(2) && {slash: true}), notes: pitches()}));
  for (const event of document.voices.flatMap(voice => voice.events).filter(item => item.notes)) {
    if (!random(odds)) event.grace = row();
    if (!random(odds * 2)) event.after = row();
    if (!random(odds)) event.articulations = [["trill"], ["short-trill"], ["mordent"], ["turn", "fermata"], ["accent", "inverted-turn"]][random(5)];
    if (event.articulations?.[0] === "trill" && random(2)) event.trillLine = true;
    if (!random(odds)) event.tremolo = 1 + random(4);
    if (event.grace) document.spans.push({id: `gx${++count}`, type: "slur", from: event.grace[0].id, to: event.id});
  }
  return document;
}
