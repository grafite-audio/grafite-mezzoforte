import assert from "node:assert/strict";
import test from "node:test";
import {addInstrument} from "../web/editor/instruments.js";
import {copyMeasures, copyStretch, insertMeasures, overwriteMeasures, parseMeasures, serializeMeasures} from "../web/editor/measure-clipboard.js";
import {clearMeasures, deleteMeasures, insertMeasure} from "../web/editor/measures.js";
import {parseFragment, pasteNotes, serializeFragment} from "../web/editor/clipboard.js";
import {layoutDocument} from "../web/layout/layout.js";
import {parseDocument, validateDocument} from "../web/model/document.js";
import {clefFinder, measureContexts, staffList} from "../web/model/music.js";
import {applyOperations} from "../web/model/operations.js";
import {pianoScore, randomSource, read, score} from "./helpers.js";

const sample = name => parseDocument(read(`../web/samples/${name}.mezzo`));
const carried = copy => parseMeasures(serializeMeasures(copy));
const run = (document, operations) => {
  const result = applyOperations(document, operations);
  assert.deepEqual(validateDocument(result), []);
  return result;
};
const insert = (document, place, copy) => { const {operations, ids} = insertMeasures(document, place, carried(copy)); return {document: run(document, operations), ids}; };
const idsOf = (document, from = 0, to) => document.measures.slice(from, to).map(({id}) => id);

// What a reader sees in every measure, without the names.
function reading(document) {
  const clefs = clefFinder(document), names = new Map(), where = new Map();
  const contexts = measureContexts(document);
  contexts.forEach((context, i) => document.voices.filter(voice => voice.measure === context.id).forEach(voice => voice.events.forEach((event, j) => {
    for (const item of [event, ...event.notes ?? [], ...[...event.grace ?? [], ...event.after ?? []].flatMap(small => [small, ...small.notes])]) where.set(item.id, `${i} ${voice.staff} ${voice.voice} ${j} ${item.step ?? ""}${item.octave ?? ""}`);
  })));
  const plain = value => JSON.stringify(value, (key, item) => key === "id" ? undefined : key === "tuplet" ? names.get(item) ?? (names.set(item, names.size), names.size - 1) : item);
  const order = new Map(contexts.map(({id}, i) => [id, i]));
  return contexts.map(({id, time, key, length, measure}, i) => {
    names.clear();
    return [time, key, length, measure.repeatStart, measure.repeatEnd, measure.ending, staffList(document).map(staff => [clefs.at(id, staff.id), clefs.changes(id, staff.id).filter(change => change.onset[0])]),
      document.voices.filter(voice => voice.measure === id).map(({staff, voice, events}) => plain([staff, voice, events])).sort(),
      (document.marks ?? []).filter(mark => mark.measure === id).map(({id: _, measure: __, until, ...mark}) => plain([mark, until && [order.get(until.measure) - i, until.onset]])).sort(),
      document.spans.filter(span => where.get(span.from).startsWith(`${i} `)).map(({id: _, from, to, ...span}) => JSON.stringify([span, where.get(from).split(" ").slice(1), Number(where.get(to).split(" ")[0]) - i, where.get(to).split(" ").slice(1)])).sort()];
  });
}

test("copied measures come back as they are, and the rest does not change", () => {
  const random = randomSource(3);
  for (const name of ["ode-to-joy", "small-study", "small-waltz", "twinkle"]) {
    const document = sample(name), {length} = document.measures, before = reading(document);
    for (let round = 0; round < 25; round++) {
      const from = random(length), to = from + 1 + random(length - from), at = random(length + 1);
      const copy = copyMeasures(document, idsOf(document, from, to));
      assert.deepEqual(validateDocument(copy), []);
      const {document: after, ids} = insert(document, {before: document.measures[at]?.id ?? null, staff: "s1"}, copy);
      assert.equal(ids.length, to - from);
      assert.deepEqual(idsOf(after, at, at + to - from), ids);
      const seen = reading(after), notes = list => list.map(item => item.slice(0, 7).concat([item[7]]));
      assert.deepEqual(notes(seen.slice(at, at + to - from)).map(item => item.toSpliced(5, 1)), notes(before.slice(from, to)).map(item => item.toSpliced(5, 1)), `${name} ${from}-${to} at ${at}`);
      assert.deepEqual(notes(seen.toSpliced(at, to - from)), notes(before));
      assert.ok(layoutDocument(after).pages.length);
      // Taking them away again leaves the piece as it was, apart from ties over the place.
      const back = run(after, deleteMeasures(after, ids));
      assert.deepEqual(notes(reading(back)), notes(before));
    }
  }
});

test("measures that are cut and inserted in the same place change nothing", () => {
  const document = sample("small-waltz"), ids = idsOf(document, 2, 5), copy = copyMeasures(document, ids);
  const cut = run(document, deleteMeasures(document, ids));
  assert.equal(cut.measures.length, document.measures.length - 3);
  const {document: back} = insert(cut, {before: cut.measures[2].id, staff: "s1"}, copy);
  assert.deepEqual(reading(back).map(item => item[7]), reading(document).map(item => item[7]));
});

test("signatures and clefs hold where they did", () => {
  const source = {...score("key=2 time=3/4 c5/4 d5/4 e5/4|time=2/4 g4/2"), clefs: [{id: "c1", measure: "m1", staff: "s1", onset: [1, 4], clef: "F4"}]};
  const target = score("c5/1|d5/1|e5/1", {key: -1});
  for (const at of [0, 1, 3]) {
    const {document} = insert(target, {before: target.measures[at]?.id ?? null, staff: "s1"}, copyMeasures(source, ["m1", "m2"]));
    const contexts = measureContexts(document), clefs = clefFinder(document);
    assert.deepEqual(contexts.map(({time, key}) => [time.join("/"), key]), [["4/4", -1], ["4/4", -1], ["4/4", -1]].toSpliced(at, 0, ["3/4", 2], ["2/4", 2]));
    assert.deepEqual(contexts.map(({id}) => clefs.at(id, "s1")), ["G2", "G2", "G2"].toSpliced(at, 0, "G2", "F4"));
  }
  // Where nothing changes nothing is written.
  const same = insert(target, {before: "m2", staff: "s1"}, copyMeasures(target, ["m3"])).document;
  assert.deepEqual(same.measures.map(({time, key}) => [time, key]), [[[4, 4], -1], ...Array(3).fill([undefined, undefined])]);
  assert.equal(same.clefs?.length ?? 0, 0);
});

test("staves go from the chosen one down", () => {
  const piano = pianoScore("c5/1|d5/1", "c3/1|d3/1"), voice = run(piano, addInstrument(piano, ["Voice", "V.", ["G2"]]));
  const names = staffList(voice).map(({id}) => id);
  assert.equal(names.length, 3);
  const at = (document, id) => names.map(staff => document.voices.find(item => item.measure === id && item.staff === staff)?.events[0].notes[0].octave ?? "-").join(" ");
  const put = staff => { const {document, ids} = insert(voice, {before: "m2", staff}, copyMeasures(piano, ["m1"])); return at(document, ids[0]); };
  assert.equal(put(names[0]), "5 3 -");
  assert.equal(put(names[1]), "- 5 3");
  assert.throws(() => put(names[2]), /need 2 staves/);
  assert.throws(() => insert(piano, {before: "m2", staff: names[1]}, copyMeasures(voice, ["m1"])), /need 3 staves/);
  // In a score with as many staves, any of them will do.
  const {document, ids} = insert(piano, {before: null, staff: staffList(piano)[1].id}, copyMeasures(piano, ["m2"]));
  assert.deepEqual(document.voices.filter(item => item.measure === ids[0]).map(item => item.events[0].notes[0].octave), [5, 3]);
});

test("a tie does not go over new measures", () => {
  const document = score("c5/1~|c5/1~|c5/1");
  assert.equal(run(document, insertMeasure(document, "m2")).spans.length, 1);
  const {document: after} = insert(document, {before: "m3", staff: "s1"}, copyMeasures(document, ["m1", "m2"]));
  assert.equal(after.spans.length, 2);        // the first one, and the one that was copied
});

test("pasting over replaces the music and keeps the measures", () => {
  const document = pianoScore("c5/1|d5/1|e5/1|f5/1", "c3/1|d3/1|e3/1|f3/1"), copy = copyMeasures(document, ["m1", "m2"]);
  const {operations, ids} = overwriteMeasures(document, {measure: "m3", staff: "s1"}, carried(copy)), after = run(document, operations);
  assert.deepEqual(ids, ["m3", "m4"]);
  assert.deepEqual(reading(after).map(item => item[7]).slice(2), reading(document).map(item => item[7]).slice(0, 2));
  // Silence is copied too, and the piece grows at its end.
  const empty = run(document, clearMeasures(document, ["m1"], ["s1", "s2"]));
  const grown = overwriteMeasures(empty, {measure: "m4", staff: "s1"}, carried(copyMeasures(empty, ["m1", "m2"])));
  const result = run(empty, grown.operations);
  assert.equal(result.measures.length, 5);
  assert.equal(result.voices.filter(voice => voice.measure === "m4").length, 0);
  assert.deepEqual(reading(result)[4][7], reading(empty)[1][7]);
  // Other barlines: the notes flow.
  const waltz = score("time=3/4 R|R|R");
  const flowed = run(waltz, overwriteMeasures(waltz, {measure: "m1", staff: "s1"}, carried(copyMeasures(score("c5/1|d5/1"), ["m1", "m2"]))).operations);
  assert.deepEqual(flowed.measures.map(({id}) => flowed.voices.find(voice => voice.measure === id)).map(voice => voice.events.map(event => `${event.notes?.[0].step ?? "r"}${event.dur.join("/")}`).join(" ")), ["C3/4", "C1/4 D1/2", "D1/2 r1/4"]);
});

test("one staff of some measures is copied as notes, silence included", () => {
  const document = pianoScore("c5/1|R|e5/1", "c3/1|d3/1|e3/1");
  const {fragment} = copyStretch(document, ["m2", "m3"], ["s1"]);
  assert.deepEqual(fragment.length, [2, 1]);
  const after = run(document, pasteNotes(document, {measure: "m1", staff: "s1", onset: [0, 1]}, parseFragment(serializeFragment(fragment))).operations);
  assert.deepEqual(after.voices.filter(voice => voice.staff === "s1").map(voice => [voice.measure, voice.events[0].notes?.[0].step]), [["m2", "E"], ["m3", "E"]]);
  assert.equal(after.voices.filter(voice => voice.staff === "s2").length, 3);
});

test("other texts and damaged ones are told apart", () => {
  const text = serializeMeasures(copyMeasures(score("c5/1|d5/1"), ["m1"]));
  assert.equal(parseMeasures("hello"), null);
  assert.equal(parseMeasures(serializeFragment({format: "x"})), null);
  assert.equal(parseFragment(text), null);
  assert.throws(() => parseMeasures(text.replace('"version":1', '"version":9')), /another version/);
  assert.throws(() => parseMeasures(text.replace('"step":"C"', '"step":"H"')), /damaged/);
  assert.throws(() => parseMeasures('{"format":"grafite.mezzoforte.measures","version":1}'), /damaged/);
});
