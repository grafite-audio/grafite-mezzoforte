import assert from "node:assert/strict";
import test from "node:test";
import {createDocument, DocumentError, nextId, parseDocument, serializeDocument, soundingDuration,
  validateDocument} from "../web/model/document.js";
import {musicalDocument, read, textItem} from "./helpers.js";

const pathsAfter = change => {
  const document = musicalDocument();
  change(document);
  return validateDocument(document).map(error => error.path);
};

test("new documents, samples and music are valid and survive a round trip", () => {
  const documents = [createDocument(), createDocument({size: "Letter", landscape: true}), musicalDocument(),
    ...["single-staff", "piano", "print-check", "ode-to-joy", "small-study", "small-waltz", "twinkle"].map(name => parseDocument(read(`../web/samples/${name}.mezzo`)))];
  for (const document of documents) {
    assert.deepEqual(validateDocument(document), []);
    assert.deepEqual(parseDocument(serializeDocument(document)), document);
  }
  assert.equal(createDocument({landscape: true}).page.width, 297);
});

test("validation points at the wrong value", () => {
  const cases = [
    [d => { d.page.width = NaN; }, "page.width"],
    [d => { d.page.margins.left = 200; }, "page.margins"],
    [d => { d.layers.pop(); }, "layers"],
    [d => { d.layers = [d.layers[2], d.layers[1], d.layers[0], d.layers[3], d.layers[4]]; }, "layers"],
    [d => { d.freeItems = [textItem("t1", {layer: "music"})]; }, "freeItems[0].layer"],
    [d => { d.freeItems = [textItem("e1")]; }, "voices[0].events[0]"],
    [d => { d.freeItems = [null]; }, "freeItems[0]"],
    [d => { d.parts = []; }, "parts"],
    [d => { delete d.measures[0].time; }, "measures[0].time"],
    [d => { d.voices[0].staff = "s9"; }, "voices[0].staff"],
    [d => { d.voices[1].measure = "m1"; }, "voices[1]"],
    [d => { d.voices[0].events[0].dur = [5, 8]; }, "voices[0].events[0].dur"],
    [d => { d.voices[0].events[0].notes[0].step = "H"; }, "voices[0].events[0].notes[0].step"],
    [d => { d.spans[0].to = "gone"; }, "spans[0].to"],
  ];
  for (const [change, path] of cases) assert.ok(pathsAfter(change).includes(path), `expected an error at ${path}`);
});

test("damaged files are refused without crashing", () => {
  for (const text of ["", "{", "null", "[]", "3", '{"format":"other","version":1}',
    '{"format":"grafite.mezzoforte","version":1}', '{"format":"grafite.mezzoforte","version":"1"}'])
    assert.throws(() => parseDocument(text), DocumentError, text);
  assert.throws(() => parseDocument('{"format":"grafite.mezzoforte","version":4}'), /newer/);
  // Replace each top-level value in turn with every kind of wrong value.
  for (const key of Object.keys(musicalDocument()))
    for (const wrong of [null, 1, "x", {}, [], [null], [1], [{}], [[]]])
      assert.doesNotThrow(() => validateDocument({...musicalDocument(), [key]: wrong}), `${key}: ${JSON.stringify(wrong)}`);
});

test("ids and durations", () => {
  assert.equal(nextId(musicalDocument(), "n"), "n4");
  assert.equal(nextId(createDocument(), "t"), "t1");
  assert.deepEqual(soundingDuration({dur: [1, 8], ratio: [2, 3]}), [1, 12]);
  assert.equal(soundingDuration({rest: "measure"}), null);
});
