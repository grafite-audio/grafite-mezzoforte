import assert from "node:assert/strict";
import test from "node:test";
import {parseDocument, serializeDocument, validateDocument} from "../web/model/document.js";
import {compare} from "../web/model/fraction.js";
import {clefFinder, contentEnd, measureContexts} from "../web/model/music.js";
import {applyOperations} from "../web/model/operations.js";
import * as measures from "../web/editor/measures.js";
import {eventsAt, nearestPitch, tracksOf} from "../web/editor/notes.js";
import {layoutDocument} from "../web/layout/layout.js";
import {boxOf} from "../web/layout/music/shapes.js";
import {deepFreeze, pianoScore, randomSource, read, score} from "./helpers.js";

const run = (document, operations) => {
  const result = applyOperations(deepFreeze(document), operations);
  assert.deepEqual(validateDocument(result), []);
  return result;
};
const at = (measure, onset = [0, 1], staff = "s1") => ({measure, staff, onset});
const itemsOf = (scene, test) => scene.pages.flatMap(page => page.layers.flatMap(layer => layer.items)).filter(test);
const role = (document, name) => itemsOf(layoutDocument(document), item => item.role === name);
// Measures in each system, page by page.
const systems = document => layoutDocument(document).pages.map(page => {
  const counts = new Map();
  for (const slot of page.slots.filter(slot => slot.staff === "s1")) counts.set(slot.box[1], (counts.get(slot.box[1]) ?? 0) + 1);
  return [...counts.values()].join(" ");
}).join(" | ");
const show = (document, voice = 1) => measureContexts(document).map(context =>
  eventsAt(document, context, {staff: "s1", voice}).map(({event}) => (event.notes ?? []).map(note => note.step.toLowerCase() + note.octave).join("+") +
    (event.rest ? "r" : "") + (event.dur ? "/" + event.dur.join(":") : "") +
    (document.spans.some(span => span.type === "tie" && event.notes?.some(note => note.id === span.from)) ? "~" : "")).join(" ") || "-").join(" | ");

test("files of version 1 are read as the present one", () => {
  const old = JSON.parse(read("../web/samples/twinkle.mezzo"));
  const document = parseDocument(JSON.stringify({...old, version: 1}));
  assert.equal(document.version, 3);
  assert.deepEqual({...document, version: 1}, {...old, version: 1});
  assert.equal(JSON.parse(serializeDocument(document)).version, 3);
});

test("wrong repeats, endings, breaks and clefs are refused", () => {
  const document = score("c5/1|d5/1");
  for (const [field, value] of [["repeatStart", 1], ["repeatEnd", 1], ["repeatEnd", true], ["ending", []], ["ending", [2, 1]], ["ending", "1"], ["break", "line"]])
    assert.equal(validateDocument({...document, measures: [{...document.measures[0], [field]: value}, document.measures[1]]}).length, 1, field);
  const clef = {id: "c1", measure: "m1", staff: "s1", onset: [1, 2], clef: "F4"};
  assert.deepEqual(validateDocument({...document, clefs: [clef]}), []);
  for (const wrong of [{clef: "X"}, {measure: "m9"}, {staff: "s9"}, {onset: [2, 4]}])
    assert.equal(validateDocument({...document, clefs: [{...clef, ...wrong}]}).length, 1);
  assert.equal(validateDocument({...document, clefs: [clef, {...clef, id: "c2"}]}).length, 1);
});

test("a clef holds from its moment to the next change", () => {
  let document = score("c5/2 c4/2|c4/1|c5/1");
  document = run(document, measures.setClef(document, at("m1", [1, 2]), "F4"));
  document = run(document, measures.setClef(document, at("m3"), "G2"));
  const clefs = clefFinder(document);
  assert.deepEqual([clefs.at("m1", "s1"), clefs.at("m1", "s1", [1, 2]), clefs.at("m2", "s1"), clefs.at("m3", "s1"), clefs.at(null, "s1")], ["G2", "F4", "F4", "G2", "G2"]);
  const silent = {...score("|"), clefs: [{id: "c1", measure: "m2", staff: "s1", onset: [0, 1], clef: "F4"}]};
  assert.deepEqual(["m1", "m2"].map(measure => nearestPitch(silent, {measure, staff: "s1", voice: 1, onset: [0, 1]}, "D").octave), [5, 3]);
  // Small clefs: one at beat 3, one before the barline of measure 3.
  const drawn = role(document, "clef");
  assert.deepEqual(drawn.map(item => item.name), ["gClef", "fClef", "gClef"]);
  assert.ok(drawn[1].space < drawn[0].space);
  const {slots: [first, second, third]} = layoutDocument(document).pages[0];
  assert.ok(drawn[1].x > first.events[0].x && drawn[1].x < first.events[1].x);
  assert.ok(drawn[2].x > second.events[0].x && drawn[2].x < third.box[0]);
  // The clef that already holds takes the change away; the first is that of the staff.
  document = run(document, measures.setClef(document, at("m1", [1, 2]), "G2"));
  assert.equal(document.clefs.length, 1);
  assert.equal(role(document, "clef").length, 1);
  document = run(document, measures.setClef(document, at("m1"), "C3"));
  assert.equal(document.parts[0].staves[0].clef, "C3");
});

test("a deleted measure leaves its clef and repeats to the others", () => {
  let document = score("c5/1|c4/1|c4/1|c4/1");
  document = run(document, measures.setClef(document, at("m2", [1, 2]), "F4"));
  document = run(document, measures.setRepeatStart(document, "m2", true));
  document = run(document, measures.setRepeatEnd(document, "m4", 2));
  document = run(document, measures.deleteMeasure(document, "m2"));
  assert.equal(clefFinder(document).at("m3", "s1"), "F4");
  assert.equal(document.measures[1].repeatStart, true);
  document = run(document, measures.deleteMeasure(document, "m4"));
  assert.equal(document.measures[1].repeatEnd, 2);
  document = run(document, measures.deleteMeasure(document, "m3"));
  assert.deepEqual([document.measures.length, document.clefs], [1, []]);
});

test("repeats that meet share a barline, but not over a break", () => {
  let document = score("c5/1|d5/1|e5/1|f5/1");
  document = run(document, measures.setRepeatEnd(document, "m2", 2));
  document = run(document, measures.setRepeatStart(document, "m3", true));
  assert.equal(role(document, "repeat").length, 2);
  assert.equal(role(document, "barline").length, 1 + 3 + 1 + 2);
  const broken = run(document, measures.setBreak(document, "m2", "system"));
  assert.equal(role(broken, "repeat").length, 2);
  assert.equal(role(broken, "barline").length, 1 + 2 + 2 + 1 + 2);
  assert.equal(systems(broken), "2 2");
});

test("endings are runs of measures", () => {
  let document = score("c5/1|d5/1|e5/1|f5/1|g5/1");
  document = run(document, measures.setEnding(document, ["m2", "m3"], measures.parseEnding("1, 2")));
  document = run(document, measures.setRepeatEnd(document, "m3", 3));
  document = run(document, measures.setEnding(document, ["m4"], measures.parseEnding("3")));
  const drawn = role(document, "ending");
  assert.deepEqual(drawn.map(({items}) => [items.find(item => item.kind === "text").content, items.filter(item => item.kind === "line").length]), [["1. 2.", 3], ["3.", 2]]);
  assert.equal(drawn[0].box[1], drawn[1].box[1]);
  assert.equal(role(document, "times").length, 1);
  // A measure inserted inside an ending belongs to it.
  const longer = run(document, measures.insertMeasure(document, "m3"));
  assert.deepEqual(longer.measures[2].ending, [1, 2]);
  assert.equal(role(longer, "ending").length, 2);
  assert.deepEqual([measures.parseEnding("1-3"), measures.parseEnding(" 2. "), measures.parseEnding("")], [[1, 2, 3], [2], null]);
  for (const wrong of ["x", "1,x", "1-"]) assert.throws(() => measures.parseEnding(wrong), /numbers of an ending/);
});

test("the end of a system announces what comes", () => {
  let document = score("c5/1|key=3 time=3/4 c#5/2.|key=0 c5/2.");
  document = run(document, measures.setBreak(document, "m1", "system"));
  document = run(document, measures.setBreak(document, "m2", "system"));
  const names = (kind, top) => role(document, kind).filter(item => Math.abs(item.y - top) < 7).map(item => item.name);
  const tops = [...new Set(layoutDocument(document).pages[0].slots.map(slot => slot.box[1]))];
  const sharp = "accidentalSharp", natural = "accidentalNatural";
  assert.deepEqual(names("key", tops[0] + 2), [sharp, sharp, sharp]);
  assert.deepEqual(names("time", tops[0] + 2), ["timeSig4", "timeSig4", "timeSig3", "timeSig4"]);
  assert.deepEqual(names("key", tops[1] + 2), [sharp, sharp, sharp, natural, natural, natural]);
  assert.deepEqual(names("key", tops[2] + 2), []);
  // Nothing after a final barline.
  const closed = run(document, measures.setBarline(document, "m1", "final"));
  assert.equal(role(closed, "time").length, 4);
});

test("forced breaks", () => {
  const document = score(Array(12).fill("c5/4 d5/4 e5/2").join("|"));
  assert.equal(systems(run(document, measures.setBreak(document, "m2", "system"))).split(" ")[0], "2");
  const paged = run(document, measures.setBreak(document, "m3", "page"));
  assert.equal(systems(paged).split(" | ")[0], "3");
  assert.equal(layoutDocument(paged).pages.length, 2);
  assert.equal(systems(run(paged, measures.setBreak(paged, "m3", null))), systems(document));
});

test("breaks suit the whole piece", () => {
  // Filling each system in turn would leave one measure alone at the end.
  const widths = [];
  for (let count = 6; count < 30; count++) {
    const list = systems(score(Array(count).fill("c5/8 d5/8 e5/8 f5/8 g5/4 e5/4").join("|"))).split(" ").map(Number);
    assert.equal(list.reduce((a, b) => a + b), count);
    widths.push(Math.max(...list) - Math.min(...list));
  }
  assert.ok(widths.every(spread => spread <= 2), widths.join());
});

test("music flows into the measures of a new time", () => {
  let document = score("c5/4 d5/4 e5/4 f5/4|g5/2 a5/2|b5/1");
  document.spans.push({id: "x1", type: "slur", from: "e1", to: "e6"});
  document.marks = [{id: "k1", type: "dynamic", text: "f", measure: "m2", staff: "s1", onset: [1, 2]}];
  const three = run(document, measures.rebar(document, "m1", [3, 4]));
  assert.equal(show(three), "c5/1:4 d5/1:4 e5/1:4 | f5/1:4 g5/1:2 | a5/1:2 b5/1:4~ | b5/3:4");
  assert.deepEqual(three.marks, [{...document.marks[0], measure: "m3", onset: [0, 1]}]);
  assert.equal(three.spans.filter(span => span.type === "slur").length, 1);
  const back = run(three, measures.rebar(three, "m1", [4, 4]));
  assert.equal(show(back), show(document));
  assert.deepEqual([back.marks, back.spans.length], [document.marks, 1]);
});

test("new measures stop at the next signature and keep what is around", () => {
  let document = score("c5/1|d5/2 e5/2~|e5/1|time=3/4 f5/2.");
  document = run(document, measures.setRepeatStart(document, "m2", true));
  document = run(document, measures.setRepeatEnd(document, "m3", 2));
  document = run(document, measures.setClef(document, at("m3"), "F4"));
  document = {...document, spans: [...document.spans, {id: "x9", type: "slur", from: "e1", to: "e2"}, {id: "x8", type: "slur", from: "e3", to: "e5"}]};
  const changed = run(document, measures.rebar(document, "m2", [2, 4]));
  assert.equal(show(changed), "c5/1:1 | d5/1:2 | e5/1:2~ | e5/1:2~ | e5/1:2 | f5/3:4");
  assert.deepEqual(changed.measures.map(measure => measure.time?.join("/") ?? ""), ["4/4", "2/4", "", "", "", "3/4"]);
  assert.deepEqual([changed.measures[1].repeatStart, changed.measures[4].repeatEnd], [true, 2]);
  assert.equal(clefFinder(changed).at(changed.measures[3].id, "s1"), "F4");
  assert.equal(clefFinder(changed).at(changed.measures[2].id, "s1"), "G2");
  assert.equal(changed.spans.filter(span => span.type === "slur").length, 2);
  // Back to the signature that holds before: it is not written twice.
  const back = run(changed, measures.rebar(changed, "m2", [4, 4]));
  assert.equal(back.measures[1].time, undefined);
  assert.equal(show(back), show(document));
});

test("a pickup stays, and tuplets are not cut", () => {
  const document = score("length=1/4 g4/4|c5/4 d5/4 e5/4 f5/4|g5/1");
  const changed = run(document, measures.rebar(document, "m1", [3, 4]));
  assert.equal(show(changed), "g4/1:4 | c5/1:4 d5/1:4 e5/1:4 | f5/1:4 g5/1:2~ | g5/1:2 r/1:4");
  const tuplet = score("c5/2 {3:2 d5/4 e5/4 f5/4 }");
  assert.throws(() => measures.rebar(tuplet, "m1", [3, 4]), /cross a barline/);
  assert.throws(() => measures.rebar(score("c5/1 d5/4"), "m1", [3, 4]), /too full/);
});

test("random changes of time keep the notes, the measures full and the way back", () => {
  const random = randomSource(9);
  const sounds = document => {      // every note that starts, in order of time
    const held = new Set(document.spans.filter(span => span.type === "tie").map(span => span.to));
    let start = 0;
    return measureContexts(document).flatMap(context => {
      const list = tracksOf(document).flatMap(track => eventsAt(document, context, track).flatMap(({event, onset}) =>
        (event.notes ?? []).filter(note => !held.has(note.id)).map(note => `${(start + onset[0] / onset[1]).toFixed(5)} ${track.staff}${track.voice} ${note.step}${note.octave}`)));
      start += context.length[0] / context.length[1];
      return list;
    }).sort();
  };
  let done = 0;
  for (let i = 0; i < 120; i++) {
    let document = parseDocument(read(`../web/samples/${["small-waltz", "ode-to-joy", "twinkle", "small-study"][i % 4]}.mezzo`));
    let before = sounds(document);
    for (let step = 0; step < 3; step++) {
      const time = [[2, 4], [3, 4], [4, 4], [6, 8], [5, 4], [3, 8]][random(6)];
      const id = document.measures[random(4) ? 0 : random(document.measures.length)].id;
      if (random(2)) document = run(document, measures.setClef(document, at(document.measures[random(document.measures.length)].id, [random(3), 1][0] ? [1, 4] : [0, 1]), ["G2", "F4", "C3"][random(3)]));
      // Before another signature the last new measure is filled with rests, and
      // what follows starts later: then only the notes are compared.
      const free = !document.measures.slice(document.measures.findIndex(measure => measure.id === id) + 1).some(measure => measure.time);
      try { document = run(document, measures.rebar(document, id, time)); }
      catch (error) { if (!/cross a barline|cannot be divided|too full/.test(error.message)) throw error; continue; }
      done++;
      const names = list => list.map(text => text.slice(text.indexOf(" "))).sort();
      if (free) assert.deepEqual(sounds(document), before, `round ${i}`);
      else assert.deepEqual(names(sounds(document)), names(before), `round ${i}`);
      before = sounds(document);
      for (const context of measureContexts(document)) for (const track of tracksOf(document)) {
        const items = eventsAt(document, context, track);
        if (items.length) assert.equal(compare(contentEnd(items), context.length), 0);
      }
    }
    assert.deepEqual(layoutDocument(document).warnings, []);
  }
  assert.ok(done > 200, String(done));
});

test("clefs, repeats and signatures never touch the notes", () => {
  const random = randomSource(21);
  const overlap = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax + aw > bx + 0.01 && bx + bw > ax + 0.01 && ay + ah > by + 0.01 && by + bh > ay + 0.01;
  for (let round = 0; round < 40; round++) {
    const hand = low => Array.from({length: 14}, () => Array.from({length: 4}, () => `${"cdefgab"[random(7)]}${["", "#", "b"][random(3)]}${low + random(2)}/4`).join(" ")).join("|");
    let document = pianoScore(hand(4), hand(3), {key: random(15) - 7});
    for (let i = 0; i < 8; i++) document = run(document, measures.setClef(document,
      at(`m${1 + random(14)}`, [[0, 1], [1, 4], [1, 2], [3, 4], [1, 8]][random(5)], `s${1 + random(2)}`), ["G2", "F4", "C3", "C4"][random(4)]));
    for (let i = 0; i < 3; i++) {
      document = run(document, measures.setRepeatStart(document, `m${1 + random(14)}`, true));
      document = run(document, measures.setRepeatEnd(document, `m${1 + random(14)}`, 2 + random(2)));
      document = run(document, measures.setKey(`m${2 + random(13)}`, random(15) - 7));
      document = run(document, measures.setEnding(document, [`m${1 + random(14)}`], [1 + random(2)]));
      if (random(3) === 0) document = run(document, measures.setBreak(document, `m${1 + random(14)}`, "system"));
    }
    const scene = layoutDocument(document);
    assert.deepEqual(scene.warnings, []);
    for (const page of scene.pages) {
      const items = page.layers.flatMap(layer => layer.items);
      const shapes = items.filter(item => item.role === "note").flatMap(item => item.items.filter(child => child.kind === "glyph" && !child.name.startsWith("flag")).map(boxOf));
      const signs = items.filter(item => ["clef", "key", "time", "repeat", "barline"].includes(item.role)).map(item => ({item, box: boxOf(item)}));
      for (const {item, box} of signs) {
        for (const shape of shapes) assert.ok(!overlap(shape, box), `round ${round}: ${item.role} on a note`);
        assert.ok(box[0] + box[2] <= 195.01, `round ${round}: ${item.role} leaves the page`);
        // Different signs stay apart; those of one kind may nest.
        for (const other of signs) if (other.item.role !== item.role) assert.ok(!overlap(box, other.box), `round ${round}: ${item.role} and ${other.item.role}`);
      }
      for (const item of items.filter(item => item.role === "ending"))
        for (const shape of shapes) assert.ok(!overlap(shape, item.box), `round ${round}: an ending on a note`);
    }
  }
});
