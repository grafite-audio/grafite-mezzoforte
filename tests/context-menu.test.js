import assert from "node:assert/strict";
import test from "node:test";
import {keyNames, menuEntries} from "../web/editor/context-menu.js";
import {kindOf} from "../web/editor/commands.js";
import {parseDocument} from "../web/model/document.js";
import {pianoScore, read, score} from "./helpers.js";

const at = {page: 0, x: 10, y: 10};
const app = (document, state = {}) => ({document, selection: [], focus: null, chosenMeasures: [], input: {active: false}, ...state,
  get selectionKind() { return this.selection.length ? kindOf(document, this.selection[0]) : null; }});
const labels = (...state) => menuEntries(app(...state), at).filter(Boolean).map(entry => entry.label);

test("the menu follows what is under the pointer", () => {
  const document = pianoScore("c5/4 d5/4 e5/2", "c3/1"), note = document.voices[0].events[0].notes[0].id;
  assert.ok(labels(document, {selection: [note]}).includes("To the staff below"));
  assert.ok(!labels(score("c5/1"), {selection: [score("c5/1").voices[0].events[0].id]}).includes("To the staff below"));
  assert.ok(labels(document, {focus: {measure: "m1"}, chosenMeasures: ["m1"]}).includes("Delete measure"));
  assert.ok(labels(document, {focus: {measure: "m1"}, chosenMeasures: ["m1", "m2"]}).includes("Delete measures"));
  assert.deepEqual(labels(document)[0], "Add text here…");
  assert.ok(labels(document, {input: {active: true}}).includes("Stop writing"));
  const waltz = parseDocument(read("../web/samples/small-waltz.mezzo"));
  const slur = waltz.spans.find(span => span.type === "slur"), mark = waltz.marks.find(item => item.type === "dynamic"), [text] = waltz.freeItems;
  assert.deepEqual(labels(waltz, {selection: [slur.id]}), ["Reset position", "Delete"]);
  assert.equal(labels(waltz, {selection: [mark.id]})[0], "Edit…");
  assert.deepEqual(labels(waltz, {selection: [text.id]}), ["Edit…", "Delete"]);
  assert.deepEqual(labels(waltz, {selection: waltz.freeItems.slice(0, 2).map(item => item.id)}), ["Delete"]);
});

test("keys are written as on the keyboard of the reader", () => {
  assert.deepEqual(["Ctrl+X", "Ctrl+Shift+V", "Alt+↑", "Q"].map(keyNames(true)), ["⌘X", "⇧⌘V", "⌥↑", "Q"]);
  assert.equal(keyNames(false)("Ctrl+X"), "Ctrl+X");
});
