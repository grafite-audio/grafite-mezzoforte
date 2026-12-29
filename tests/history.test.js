import assert from "node:assert/strict";
import test from "node:test";
import {createDocument, DocumentError, nextId} from "../web/model/document.js";
import {applyOperations, OperationError} from "../web/model/operations.js";
import {History} from "../web/model/history.js";
import {deepFreeze, musicalDocument, randomSource, textItem} from "./helpers.js";

test("operations address list members by id and share untouched parts", () => {
  const before = deepFreeze(musicalDocument());
  const after = applyOperations(before, [
    {op: "insert", path: ["freeItems"], value: textItem("t1")},
    {op: "insert", path: ["freeItems"], value: textItem("t2"), before: "t1"},
    {op: "set", path: ["freeItems", "#t1", "anchor", "dx"], value: 3},
    {op: "remove", path: ["measures", "#m1", "key"]},
    {op: "remove", path: ["voices", "#v1", "events", "#e2"]},
  ]);
  assert.deepEqual(after.freeItems.map(item => item.id), ["t2", "t1"]);
  assert.equal(after.freeItems[1].anchor.dx, 3);
  assert.equal("key" in after.measures[0], false);
  assert.deepEqual(after.voices[0].events.map(event => event.id), ["e1", "e3"]);
  assert.equal(after.voices[1], before.voices[1]);
  assert.equal(after.parts, before.parts);
});

test("wrong operations are refused", () => {
  const document = deepFreeze(musicalDocument());
  for (const operation of [
    null, {}, {op: "move", path: ["page"]}, {op: "toString", path: ["page"]}, {op: "set", path: [], value: 1},
    {op: "set", path: ["page", "width"]}, {op: "set", path: ["measures", "0"], value: {id: "m1"}},
    {op: "set", path: ["measures", "#m1", "id"], value: "m9"}, {op: "set", path: ["measures", "#m1"], value: {id: "m9"}},
    {op: "set", path: ["__proto__", "x"], value: 1}, {op: "set", path: ["page", "__proto__"], value: {}},
    {op: "set", path: ["page", "width", "x"], value: 1}, {op: "remove", path: ["page", "nothing"]},
    {op: "remove", path: ["measures", "#gone"]}, {op: "insert", path: ["page"], value: {id: "a1"}},
    {op: "insert", path: ["freeItems"], value: {}}, {op: "insert", path: ["freeItems"], value: textItem("t1"), before: "gone"},
  ]) assert.throws(() => applyOperations(document, [operation]), OperationError, JSON.stringify(operation));
});

test("undoing a long random session restores the first document", () => {
  const random = randomSource(20261229);
  const start = deepFreeze(musicalDocument());
  const original = structuredClone(start);
  const history = new History(start);
  const states = [start];
  for (let i = 0; i < 400; i++) {
    const items = history.document.freeItems;
    const chosen = items.length ? items[random(items.length)].id : null;
    const operation = !chosen || random(3) === 0
      ? {op: "insert", path: ["freeItems"], value: textItem(nextId(history.document, "t")), before: random(2) ? chosen : null}
      : random(3) === 0 ? {op: "remove", path: ["freeItems", "#" + chosen]}
      : random(2) ? {op: "set", path: ["freeItems", "#" + chosen, "anchor", "dx"], value: random(100)}
      : {op: "set", path: ["style", "staffHeight"], value: 5 + random(5)};
    history.commit("Random", [operation]);
    states.push(deepFreeze(history.document));
  }
  const end = structuredClone(history.document);
  for (let i = states.length - 1; i > 0; i--) {
    assert.deepEqual(history.document, states[i]);
    assert.equal(history.undo(), true);
  }
  assert.equal(history.undo(), false);
  assert.deepEqual(history.document, original);
  assert.equal(history.modified, false);
  while (history.redo());
  assert.deepEqual(history.document, end);
});

test("a transaction that breaks the document changes nothing", () => {
  const history = new History(createDocument());
  const before = history.document;
  const insert = {op: "insert", path: ["freeItems"], value: textItem("t1")};
  assert.throws(() => history.commit("Duplicate", [insert, insert]), DocumentError);
  assert.throws(() => history.commit("Clash", [{...insert, value: textItem("s1")}]), DocumentError);
  assert.throws(() => history.commit("Margins", [{op: "set", path: ["page", "margins", "left"], value: 500}]), DocumentError);
  assert.equal(history.document, before);
  assert.equal(history.undoLabel, null);
});

test("nudges merge into one step, except after undo or save", () => {
  const history = new History(createDocument());
  let notified = 0;
  const stop = history.subscribe(() => notified++);
  history.commit("Add text", [{op: "insert", path: ["freeItems"], value: textItem("t1")}]);
  const nudge = dx => history.commit("Move text", [{op: "set", path: ["freeItems", "#t1", "anchor", "dx"], value: dx}], {mergeKey: "move t1"});
  const dx = () => history.document.freeItems[0].anchor.dx;
  nudge(1); nudge(2); nudge(3);
  assert.equal(notified, 4);
  history.undo();
  assert.equal(dx(), 0);
  assert.equal(history.redoLabel, "Move text");
  history.redo();
  nudge(4);
  history.undo();
  assert.equal(dx(), 3);
  nudge(5);
  history.markSaved();
  assert.equal(history.modified, false);
  nudge(6);
  history.undo();
  assert.equal(dx(), 5);
  assert.equal(history.modified, false);
  stop();
  const count = notified;
  history.undo();
  assert.equal(notified, count);
});
