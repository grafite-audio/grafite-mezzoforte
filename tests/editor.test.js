import assert from "node:assert/strict";
import test from "node:test";
import {inflateSync} from "node:zlib";
import {createDocument, SYSTEM_LAYERS, validateDocument} from "../web/model/document.js";
import {History} from "../web/model/history.js";
import {layoutDocument} from "../web/layout/layout.js";
import * as commands from "../web/editor/commands.js";
import {addMeasures} from "../web/editor/measures.js";
import {createScore, hasMusic, TEMPLATES} from "../web/editor/templates.js";
import {applyOperations} from "../web/model/operations.js";
import * as geometry from "../web/editor/geometry.js";
import {crc32, withResolution} from "../web/render/png.js";
import {musicalDocument, read, textItem} from "./helpers.js";

const withItems = (...items) => new History({...createDocument(), freeItems: items});
const boxOf = (document, id) => geometry.itemsOn(layoutDocument(document).pages[0], new Set([id]))[0].box;
const close = (actual, expected, tolerance = 0.011) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`);

test("new texts of every role are valid and get free ids", () => {
  const history = new History(createDocument());
  for (const role of Object.keys(commands.TEXT_PRESETS)) {
    const item = commands.newText(history.document, role, role === "free" ? {page: 1, x: 50, y: 60} : null);
    history.commit("Add", commands.insertItem({...item, text: role}));
  }
  assert.deepEqual(history.document.freeItems.map(item => item.id), ["t1", "t2", "t3", "t4", "t5", "t6"]);
  const [x, y] = boxOf(history.document, "t6");
  close(x, 50); close(y, 60);
  commands.TEXT_PRESETS.title.font.size === 24 || assert.fail("presets must not change");
});

test("moving and changing texts", () => {
  const history = withItems(textItem("t1"), textItem("t2", {page: "all"}));
  history.commit("Move", commands.moveItems(history.document, ["t1", "t2"], 1.23456, -2));
  assert.deepEqual(history.document.freeItems.map(item => item.anchor.dx), [1.23, 1.23]);
  assert.deepEqual(commands.moveItems(history.document, ["t1"], 0, 0.001), []);
  assert.equal(commands.moveItems(history.document, ["t1"], 0, 0, 3)[0].value, 3);
  history.commit("Bold", commands.setItems(history.document, ["t1", "t2"], ["font", "bold"], true));
  assert.deepEqual(commands.setItems(history.document, ["t1", "t2"], ["font", "bold"], true), []);
  history.commit("Delete", commands.deleteItems(["t1", "t2"]));
  assert.equal(history.document.freeItems.length, 0);
});

test("changing the anchor keeps the text in place", () => {
  const history = withItems(textItem("t1", {text: "Some words\nand more", anchor: {h: "margin-left", v: "margin-top", dx: 7, dy: 9}}));
  const before = boxOf(history.document, "t1");
  for (const change of [{h: "center"}, {v: "margin-bottom"}, {h: "margin-right"}, {h: "margin-left", v: "margin-top"}]) {
    history.commit("Anchor", commands.reanchor(history.document, ["t1"], change));
    boxOf(history.document, "t1").forEach((value, i) => close(value, before[i], 0.03));
  }
  assert.deepEqual(commands.reanchor(history.document, ["t1"], {h: "margin-left"}), []);
});

test("hidden and locked layers protect their texts", () => {
  const history = withItems(textItem("t1"), textItem("t2", {layer: "background"}));
  assert.deepEqual([...commands.selectableIds(history.document)], ["t1", "t2"]);
  history.commit("Lock", [{op: "set", path: ["layers", "#text", "locked"], value: true}]);
  assert.deepEqual([...commands.selectableIds(history.document)], ["t2"]);
  history.commit("Hide", [{op: "set", path: ["layers", "#background", "visible"], value: false}]);
  assert.equal(commands.selectableIds(history.document).size, 0);
});

test("layers can be added, reordered and removed", () => {
  const history = withItems(textItem("t1"));
  const order = () => history.document.layers.map(layer => layer.id).join(" ");
  history.commit("Add", commands.addLayer(history.document));
  assert.equal(order(), [...SYSTEM_LAYERS, "layer1"].join(" "));
  history.commit("Use", commands.setItems(history.document, ["t1"], ["layer"], "layer1"));
  history.commit("Down", commands.moveLayer(history.document, "layer1", -1));
  history.commit("Down", commands.moveLayer(history.document, "layer1", -1));
  assert.equal(order(), "background layer1 staves music annotations text");
  history.commit("Down", commands.moveLayer(history.document, "layer1", -1));
  assert.deepEqual(commands.moveLayer(history.document, "layer1", -1), []);
  assert.deepEqual(commands.moveLayer(history.document, "text", 1), []);
  history.commit("Remove", commands.removeLayer(history.document, "layer1"));
  assert.equal(order(), SYSTEM_LAYERS.join(" "));
  assert.equal(history.document.freeItems[0].layer, "text");
  while (history.undo()) assert.deepEqual(validateDocument(history.document), []);
});

test("ensembles", () => {
  const history = new History(createDocument());
  for (const name of Object.keys(commands.ENSEMBLES)) {
    history.commit("Ensemble", commands.setEnsemble(history.document, name));
    assert.equal(commands.ensembleOf(history.document), name);
    assert.deepEqual(layoutDocument(history.document).warnings, []);
  }
  assert.throws(() => commands.setEnsemble(musicalDocument(), "piano"), /notes/);
});

test("hit tests find the top item, areas find all", () => {
  const document = {...createDocument(), freeItems: [textItem("t1"), textItem("t2"), textItem("t3", {layer: "background"})]};
  const [page] = layoutDocument(document).pages;
  const all = commands.selectableIds(document);
  const [x, y, w, h] = boxOf(document, "t1");
  assert.equal(geometry.hitTest(page, x + 1, y + 1, all), "t2");
  assert.equal(geometry.hitTest(page, x + 1, y + 1, new Set(["t3", "t1"])), "t1");
  assert.equal(geometry.hitTest(page, x + w + 1, y, all), null);
  assert.equal(geometry.hitTest(page, x + w + 1, y, all, 2), "t2");
  assert.deepEqual(geometry.idsInside(page, geometry.boxBetween(x + 2, y + h + 5, x - 5, y + 1), all), ["t3", "t1", "t2"]);
});

test("moves snap to the margins and centre and stay within reach", () => {
  const {page} = createDocument();
  const box = [50, 50, 20, 10];
  // The centre of the box, at 60, meets the centre of the page, at 105.
  assert.deepEqual(geometry.snap(box, page, 44.5, 7, 1), {dx: 45, dy: 7, guides: {x: 105, y: null}});
  assert.deepEqual(geometry.snap(box, page, -29.6, -30.2, 1), {dx: -30, dy: -30, guides: {x: 20, y: 20}});
  assert.deepEqual(geometry.snap(box, page, 44.5, 7, 0.1).guides, {x: null, y: null});
  assert.deepEqual(geometry.keepOnPage(box, page, 1000, -1000), {dx: 155, dy: -55});
  assert.deepEqual(geometry.keepOnPage(box, page, 3, 4), {dx: 3, dy: 4});
  assert.deepEqual(geometry.union([[0, 0, 1, 1], [5, -2, 1, 1]]), [0, -2, 6, 3]);
  assert.equal(geometry.union([]), null);
});

test("templates are valid scores of the chosen kind", () => {
  for (const template of Object.keys(TEMPLATES)) {
    const score = createScore({template, time: [3, 4], key: -2, measures: 5, size: "Letter", title: " Notturno ", composer: "V. P."});
    assert.deepEqual(validateDocument(score), [], template);
    assert.deepEqual(score.freeItems.map(({role, text}) => [role, text]), [["title", "Notturno"], ["composer", "V. P."]]);
    assert.equal(score.measures.length, hasMusic(template) ? 5 : 0);
    if (hasMusic(template)) assert.deepEqual([score.measures[0].time, score.measures[0].key], [[3, 4], -2]);
    const [page] = layoutDocument(score).pages;
    assert.equal(page.layers.find(layer => layer.id === "staves").items.length === 0, template === "blank");
  }
  // The first note turns a white page into music.
  const blank = createScore({template: "blank"});
  assert.equal(layoutDocument(applyOperations(blank, addMeasures(blank, 4))).pages[0].slots.length, 4);
});

test("PNG files carry their resolution", () => {
  // A 1 × 1 white pixel.
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsXq2dQAAAABJRU5ErkJggg==", "base64"));
  const result = Buffer.from(withResolution(png, 300));
  assert.equal(result.length, png.length + 21);
  assert.equal(result.toString("latin1", 37, 41), "pHYs");
  assert.equal(result.readUInt32BE(41), 11811);
  assert.equal(crc32(Buffer.from("123456789")), 0xCBF43926);
  assert.equal(result.toString("latin1", 58, 62), "IDAT");
  assert.ok(inflateSync(result.subarray(62, 62 + result.readUInt32BE(54))).length);
});

test("commands and geometry never touch the browser", () => {
  for (const file of ["clipboard.js", "commands.js", "geometry.js", "instruments.js", "context-menu.js", "measure-clipboard.js", "measures.js", "move.js", "notes.js", "signs.js", "templates.js", "transpose.js"])
    assert.ok(!/\b(window|localStorage|createElement|querySelector|addEventListener)\b/.test(read(`../web/editor/${file}`)));
});
