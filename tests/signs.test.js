import assert from "node:assert/strict";
import {test} from "node:test";
import {parseDocument, validateDocument} from "../web/model/document.js";
import {applyOperations} from "../web/model/operations.js";
import {setEnsemble, selectableIds} from "../web/editor/commands.js";
import {hitTest} from "../web/editor/geometry.js";
import {clearMeasures, deleteMeasure} from "../web/editor/measures.js";
import {deleteEvents} from "../web/editor/notes.js";
import * as signs from "../web/editor/signs.js";
import {layoutDocument} from "../web/layout/layout.js";
import {chordText} from "../web/layout/music/marks.js";
import {boxOf, leaves} from "../web/layout/music/shapes.js";
import {decorate, deepFreeze, pianoScore, randomSource, score, twoVoices} from "./helpers.js";

function run(document, operations) {
  const result = applyOperations(deepFreeze(document), operations);
  assert.deepEqual(validateDocument(result), []);
  return result;
}
const eventOf = (document, id) => document.voices.flatMap(voice => voice.events).find(event => event.id === id);
const mark = (id, type, rest) => ({id, type, measure: "m1", staff: "s1", onset: [0, 1], ...rest});
const itemsOf = scene => scene.pages.flatMap(page => page.layers.flatMap(layer => layer.items.map(item => ({...item, layer: layer.id}))));
const find = (scene, id) => itemsOf(scene).filter(item => item.id === id);

test("articulations toggle together and go away with the note", () => {
  let document = score("c5/4 d5/4 r/4 e5/4");
  document = run(document, signs.toggleArticulation(document, ["e1", "n2"], "staccato"));
  assert.deepEqual(eventOf(document, "e2").articulations, ["staccato"]);
  document = run(document, signs.toggleArticulation(document, ["e2", "e4"], "staccato"));   // completes the set
  document = run(document, signs.toggleArticulation(document, ["e1", "e2"], "staccato"));   // all have it: removes it
  assert.equal(eventOf(document, "e1").articulations, undefined);
  assert.deepEqual(eventOf(document, "e4").articulations, ["staccato"]);
  assert.throws(() => signs.toggleArticulation(document, ["e3"], "accent"), /needs a note/);
  document = run(document, signs.toggleArticulation(document, ["e3"], "fermata"));
  document = run(document, deleteEvents(document, ["e4"]));
  assert.equal(document.voices[0].events.some(event => event.rest && event.articulations?.includes("staccato")), false);
});

test("slurs join each voice, hairpins only one", () => {
  let document = pianoScore("c5/4 d5/4 e5/2|c5/1", "c3/2 d3/2|c3/1");
  const upper = document.voices[0].events.map(event => event.id), lower = document.voices[2].events.map(event => event.id);
  document = run(document, signs.toggleSlur(document, [upper[2], lower[1], upper[0], lower[0]]));
  assert.deepEqual(document.spans.map(span => [span.from, span.to]), [[upper[0], upper[2]], [lower[0], lower[1]]]);
  document = run(document, signs.toggleHairpin(document, [...upper, ...lower], "crescendo"));
  assert.deepEqual([document.spans.length, document.marks.length, document.marks[0].until], [2, 1, {measure: "m1", onset: [1, 1]}]);
  document = run(document, signs.toggleSlur(document, [...upper, ...lower]));
  assert.deepEqual(document.spans, []);
  document = run(document, signs.toggleHairpin(document, [...upper, ...lower], "crescendo"));
  assert.deepEqual(document.marks, []);
  // One note goes to the next, across the barline; the last one cannot.
  document = run(document, signs.toggleSlur(document, [upper[2]]));
  assert.equal(document.spans.at(-1).to, document.voices[1].events[0].id);
  assert.throws(() => signs.toggleSlur(document, [document.voices[1].events[0].id]), /at least two/);
  document = run(document, deleteEvents(document, [upper[2]]));
  assert.deepEqual(document.spans, []);
});

test("two hairpins fit under one long note, at one height", () => {
  let document = score("c5/1|d5/1|e5/1");
  const ids = document.voices.map(voice => voice.events[0].id);
  document = run(document, signs.toggleHairpin(document, [ids[0]], "crescendo"));
  document = run(document, signs.moveEnd(document, "k1", "to", -1));
  document = run(document, signs.moveEnd(document, "k1", "to", -1));
  document = run(document, signs.toggleHairpin(document, [ids[0]], "diminuendo"));
  document = run(document, signs.moveEnd(document, "k2", "from", 1));
  document = run(document, signs.moveEnd(document, "k2", "from", 1));
  assert.deepEqual(document.marks.map(item => [item.onset, item.until.onset]), [[[0, 1], [1, 2]], [[1, 2], [1, 1]]]);
  const [grows, falls] = ["k1", "k2"].map(id => find(layoutDocument(document), id)[0].box);
  assert.equal(grows[1], falls[1]);
  assert.ok(grows[0] + grows[2] < falls[0] && falls[0] - grows[0] - grows[2] < 1);
  // The end goes on over the barline, and the start stops before the end.
  document = run(document, signs.moveEnd(document, "k2", "to", 1));
  assert.deepEqual(document.marks[1].until, {measure: "m2", onset: [1, 4]});
  assert.throws(() => { for (let i = 0; i < 9; i++) document = run(document, signs.moveEnd(document, "k1", "from", 1)); }, /some room/);
  // Notes come and go, a hairpin stays; measures take their part of it away.
  document = run(document, deleteEvents(document, [ids[0]]));
  assert.equal(document.marks.length, 2);
  document = run(document, deleteMeasure(document, "m2"));
  assert.deepEqual(document.marks[1].until, {measure: "m1", onset: [1, 1]});
  document = run(document, deleteMeasure(document, "m1"));
  assert.deepEqual(document.marks, []);
});

test("a hairpin stops before the dynamic it leads to", () => {
  const document = {...score("c5/4 d5/4 e5/4 f5/4"), marks: [{id: "k1", type: "dynamic", text: "f", measure: "m1", staff: "s1", onset: [3, 4]},
    {id: "k2", type: "crescendo", measure: "m1", staff: "s1", onset: [0, 1], until: {measure: "m1", onset: [1, 1]}}]};
  const [dynamic, hairpin] = ["k1", "k2"].map(id => find(layoutDocument(document), id)[0].box);
  assert.ok(hairpin[0] + hairpin[2] < dynamic[0]);
  assert.ok(Math.abs(hairpin[1] + hairpin[3] / 2 - dynamic[1] - dynamic[3] / 2) < 1);
});

test("hairpins of older files become marks", () => {
  const document = {...score("c5/4 d5/4 e5/2|f5/1"), version: 2};
  document.spans = [{id: "x1", type: "crescendo", from: "e2", to: "e4", offset: {dx: 0, dy: 1}}, {id: "x2", type: "slur", from: "e1", to: "e2"}];
  const now = parseDocument(JSON.stringify(document));
  assert.deepEqual([now.spans.map(span => span.id), now.marks], [["x2"], [{id: "x1", type: "crescendo", measure: "m1", staff: "s1", onset: [1, 4], until: {measure: "m2", onset: [1, 1]}, offset: {dx: 0, dy: 1}}]]);
});

test("marks stand at a moment, one of each type", () => {
  let document = score("c5/4 d5/4 e5/2|c5/1");
  document = run(document, signs.setMark(document, "dynamic", "e2", "p"));
  document = run(document, signs.setMark(document, "dynamic", "e2", "ff"));
  document = run(document, signs.setMark(document, "chord", "e2", "G7"));
  assert.deepEqual(document.marks.map(({type, onset, text}) => [type, onset, text]), [["dynamic", [1, 4], "ff"], ["chord", [1, 4], "G7"]]);
  document = run(document, deleteEvents(document, ["e2"]));      // notes change, marks stay
  assert.equal(document.marks.length, 2);
  assert.equal(run(document, signs.setMark(document, "chord", "e1", "")).marks.length, 2);
  assert.deepEqual(run(document, clearMeasures(document, ["m1"], ["s1"])).marks, []);
  assert.deepEqual(run(document, deleteMeasure(document, "m1")).marks, []);
});

test("a tempo mark completes itself", () => {
  let document = score("c5/8 d5/8 e5/8 f5/4.", {time: [6, 8]});
  document = run(document, signs.setTempo(document, "m1", {bpm: 60}));
  assert.deepEqual(signs.tempoOf(document, "m1").beat, [3, 8]);
  document = run(document, signs.setTempo(document, "m1", {text: "Allegro"}));
  document = run(document, signs.setTempo(document, "m1", {beat: null}));
  assert.equal(signs.tempoOf(document, "m1").bpm, undefined);
  document = run(document, signs.setTempo(document, "m1", {text: null}));
  assert.deepEqual(document.marks, []);
});

test("changing the ensemble takes away marks of staves that go", () => {
  const document = score("R");
  document.voices = [];
  document.parts = [{id: "p1", name: "", staves: [{id: "s9", clef: "G2"}]}];
  document.marks = [mark("k1", "tempo", {staff: "s9", text: "Lento"})];
  assert.deepEqual(run(document, setEnsemble(document, "piano")).marks, []);
});

test("lyrics skip rests and tied notes", () => {
  let document = score("c5/4 r/4 d5/2~|d5/2 e5/2");
  assert.equal(signs.nextSung(document, "e1", 1), "e3");
  assert.equal(signs.nextSung(document, "e3", 1), "e5");
  assert.equal(signs.nextSung(document, "e5", -1), "e3");
  assert.equal(signs.nextSung(document, "e5", 1), null);
  document = run(document, signs.setLyric(document, "e1", 2, "two"));
  document = run(document, signs.setLyric(document, "e1", 1, "one", "hyphen"));
  assert.deepEqual(eventOf(document, "e1").lyrics, [{verse: 1, text: "one", hyphen: true}, {verse: 2, text: "two"}]);
  document = run(document, signs.setLyric(document, "e1", 1, null));
  document = run(document, signs.setLyric(document, "e1", 2, null));
  assert.equal("lyrics" in eventOf(document, "e1"), false);
  assert.deepEqual(signs.setLyric(document, "e1", 1, null), []);
});

test("fingering goes from the lowest note up", () => {
  let document = score("c4+e4+g4/4 r/4 r/2");
  document = run(document, signs.setFingering(document, "e1", "1 3 5"));
  assert.deepEqual(eventOf(document, "e1").notes.map(note => note.fingering), ["1", "3", "5"]);
  document = run(document, signs.setFingering(document, "n2", "2"));
  assert.equal(signs.fingeringOf(document, "e1"), "1 2 5");
  assert.throws(() => signs.setFingering(document, "e1", "1 2 3 4"), /at most 3/);
  document = run(document, signs.setFingering(document, "e1", ""));
  assert.equal(signs.fingeringOf(document, "e1"), "");
});

test("signs move and go back", () => {
  let document = score("c5/4 d5/4 e5/2");
  document = run(document, signs.toggleSlur(document, ["e1", "e3"]));
  const before = find(layoutDocument(document), "x1")[0].box;
  document = run(document, signs.moveSigns(document, ["x1"], 0.5, -2));
  const after = find(layoutDocument(document), "x1")[0].box, space = document.style.staffHeight / 4;
  assert.ok(Math.abs(after[0] - before[0] - 0.5 * space) < 1e-3 && after[1] < before[1]);
  document = run(document, signs.setOffset(document, "x1", {dx: 0, dy: 0}));
  assert.equal("offset" in document.spans[0], false);
  assert.deepEqual(find(layoutDocument(document), "x1")[0].box, before);
});

test("bad signs are refused", () => {
  const broken = (...changes) => {
    const document = score("c5/4 d5/4 e5/2");
    for (const change of changes) change(document);
    return validateDocument(document).length;
  };
  assert.equal(broken(), 0);
  assert.ok(broken(d => { d.marks = [mark("k1", "dynamic", {text: "loud"})]; }));
  assert.ok(broken(d => { d.marks = [mark("k1", "tempo", {})]; }));
  assert.ok(broken(d => { d.marks = [mark("k1", "tempo", {beat: [1, 4]})]; }));
  assert.ok(broken(d => { d.marks = [mark("k1", "chord", {text: "C", staff: "s7"})]; }));
  assert.ok(broken(d => { d.marks = [mark("k1", "chord", {text: "C", offset: {dx: "1", dy: 0}})]; }));
  assert.ok(broken(d => { d.voices[0].events[0].articulations = ["staccato", "staccato"]; }));
  assert.ok(broken(d => { d.voices[0].events[0].lyrics = [{verse: 1, text: "a"}, {verse: 1, text: "b"}]; }));
  assert.ok(broken(d => { d.voices[0].events[0].notes[0].fingering = ""; }));
  assert.ok(broken(d => { d.style.partNames = "some"; }));
});

test("flats and sharps of chord symbols", () => {
  assert.equal(chordText("Bbm7b5/Ab"), "B♭m7♭5/A♭");
  assert.equal(chordText("F#7#9"), "F♯7♯9");
  assert.equal(chordText("Absus4"), "A♭sus4");
  assert.equal(chordText("Bdim"), "Bdim");
});

test("a click takes a slur only near its curve", () => {
  const document = score("c5/4 d5/4 e5/4 c5/4");
  document.spans = [{id: "x1", type: "slur", from: "e1", to: "e4"}];
  const {pages: [page]} = layoutDocument(document), allowed = selectableIds(document);
  const [slur] = find({pages: [page]}, "x1"), [x, y, w, h] = slur.box;
  assert.equal(slur.layer, "music");
  assert.equal(hitTest(page, x + w / 2, y + 0.3, allowed, 0.5), "x1");
  assert.notEqual(hitTest(page, x + w / 2, y + h - 0.1, allowed, 0.1), "x1");
});

test("spans and words continue on the next system", () => {
  const document = score(Array(30).fill("c5/4 d5/4 e5/4 f5/4").join("|"));
  const events = document.voices.flatMap(voice => voice.events);
  document.spans = [{id: "x1", type: "slur", from: "e1", to: events.at(-1).id}];
  document.marks = [...document.marks ?? [], {id: "x2", type: "diminuendo", measure: "m1", staff: "s1", onset: [1, 4], until: {measure: document.measures.at(-1).id, onset: [1, 1]}}];
  events[0].lyrics = [{verse: 1, text: "Ah", extend: true}];
  const scene = layoutDocument(document);
  const systems = new Set(scene.pages.flatMap(page => page.slots.map(slot => `${page.number} ${slot.box[1]}`))).size;
  assert.ok(systems > 3);
  assert.equal(find(scene, "x1").length, systems);
  assert.equal(find(scene, "x2").length, systems);
  // The line of the held syllable runs under every system.
  const lines = itemsOf(scene).filter(item => item.kind === "line" && item.layer === "annotations");
  assert.equal(lines.length, systems);
});

test("names of parts indent the systems", () => {
  const document = pianoScore(Array(24).fill("c5/4 d5/4 e5/4 f5/4").join("|"), Array(24).fill("c3/1").join("|"));
  const starts = () => {
    const {pages: [page]} = layoutDocument(document);
    const lefts = page.slots.filter(slot => slot.staff === "s1").map(slot => slot.box);
    const tops = [...new Set(lefts.map(box => box[1]))];
    return [tops[0], tops.at(-1)].map(top => Math.min(...lefts.filter(box => box[1] === top).map(box => box[0])));
  };
  assert.equal(...starts());
  document.style.partNames = "first";
  const [first, last] = starts();
  assert.ok(first > last + 5);
  document.style.partNames = "all";
  document.parts[0].shortName = "Pn.";
  assert.ok(starts()[1] > last);
});

// Boxes in millimetres of the signs, and of everything they must not touch.
test("signs keep clear of notes and of each other", () => {
  const random = randomSource(7);
  const pick = list => list[random(list.length)];
  const voice = low => Array.from({length: 6}, () => Array.from({length: 4}, () =>
    random(8) ? `${pick(["c", "e", "g", "a", "b"])}${low + random(3)}/4` : "r/4").join(" ")).join("|");
  let checked = 0;
  for (let round = 0; round < 60; round++) {
    const document = round % 2 ? score(voice(4)) : twoVoices(voice(5), voice(3));
    const events = document.voices.flatMap(item => item.events.filter(event => event.notes).map(event => ({event, item})));
    document.marks = [];
    let id = 0;
    for (const {event, item} of events) {
      if (!random(4)) event.articulations = [pick(["staccato", "tenuto", "accent", "marcato", "fermata"])];
      if (!random(4)) event.notes[0].fingering = String(1 + random(5));
      if (item.voice === 1 && round % 3 === 0) event.lyrics = [{verse: 1, text: pick(["la", "strength", "o", "won"]), ...(random(2) && {hyphen: true})}];
      const onset = [item.events.indexOf(event), 4];
      const at = {measure: item.measure, onset: onset[0] === 2 ? [1, 2] : onset[0] ? onset : [0, 1]};
      if (item.voice === 1 && !random(4)) document.marks.push(mark(`k${++id}`, pick(["dynamic", "direction", "chord"]), {...at, text: "pp"}));
    }
    const own = events.filter(({item}) => item.voice === 1).map(({event}) => event.id);
    for (let i = 0; i < 3; i++) {
      const from = random(own.length - 5), to = from + 1 + random(4), type = pick(["slur", "crescendo", "diminuendo"]);
      if (type === "slur") { document.spans.push({id: `y${i}`, type, from: own[from], to: own[to]}); continue; }
      const place = (at, end) => ({measure: document.measures[Math.floor(at / 4)].id, onset: [[0, 1], [1, 4], [1, 2], [3, 4], [1, 1]][at % 4 + end]});
      document.marks.push({id: `y${i}`, type, staff: "s1", ...place(from, 0), until: place(to, 1)});
    }
    if (round % 4 > 1) decorate(document, random, 5);
    assert.deepEqual(validateDocument(document), []);
    const items = itemsOf(layoutDocument(document));
    const shapes = items.filter(item => item.layer === "music" || (item.layer === "annotations" && item.role !== "measure-number"))
      .filter(item => item.role !== "slur");
    const boxes = shapes.flatMap((item, owner) => leaves(item).map(shape => ({owner, item, box: boxOf(shape)})));
    for (const a of boxes) for (const b of boxes) {
      if (a.owner >= b.owner || (a.item.layer === "music" && b.item.layer === "music")) continue;
      const over = [0, 1].map(i => Math.min(a.box[i] + a.box[i + 2], b.box[i] + b.box[i + 2]) - Math.max(a.box[i], b.box[i]));
      assert.ok(over[0] < 0.05 || over[1] < 0.05, `round ${round}: ${a.item.role} ${a.item.id} touches ${b.item.role} ${b.item.id} by ${over.map(v => v.toFixed(2))}`);
      checked++;
    }
  }
  assert.ok(checked > 10000);
});
