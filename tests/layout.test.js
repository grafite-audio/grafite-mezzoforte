import assert from "node:assert/strict";
import {readdirSync, writeFileSync} from "node:fs";
import test from "node:test";
import {createDocument, parseDocument} from "../web/model/document.js";
import {layoutDocument} from "../web/layout/layout.js";
import {systemTops} from "../web/layout/staves.js";
import {textWidth} from "../web/layout/text-metrics.js";
import {pageToTree, treeToMarkup} from "../web/render/svg.js";
import {deepFreeze, musicalDocument, read, textItem} from "./helpers.js";

const layerOf = (page, id) => page.layers.find(layer => layer.id === id);
const sample = name => deepFreeze(parseDocument(read(`../web/samples/${name}.mezzo`)));

test("an A4 page with a 30 mm header holds 13 single staves or 6 piano systems", () => {
  // 15 mm margins: music runs from 15 + 30 to 297 - 15.
  assert.equal(systemTops(45, 282, 7, 11).length, 13);
  assert.equal(systemTops(45, 282, 23, 13).length, 6);
  const tops = systemTops(45, 282, 23, 13);
  assert.equal(tops[0], 45);
  assert.ok(Math.abs(tops.at(-1) + 23 - 282) < 1e-9);
  assert.deepEqual(systemTops(0, 7, 7, 11), [0]);
  assert.deepEqual(systemTops(0, 6, 7, 11), []);
});

test("layout is repeatable and matches the reference scenes", () => {
  for (const name of ["single-staff", "piano", "ode-to-joy", "small-study", "small-waltz", "twinkle"]) {
    const scene = layoutDocument(sample(name));
    assert.deepEqual(layoutDocument(sample(name)), scene);
    const golden = new URL(`golden/${name}.json`, import.meta.url);
    if (process.env.UPDATE_GOLDEN) writeFileSync(golden, JSON.stringify(scene, null, 1) + "\n");
    // After an intended change: UPDATE_GOLDEN=1 npm test, then review the diff.
    assert.deepEqual(scene, JSON.parse(read(`golden/${name}.json`)));
  }
});

test("a centred title stays centred when the page size changes", () => {
  for (const size of ["A4", "Letter"]) {
    const document = createDocument({size});
    document.freeItems = [textItem("t1", {role: "title", text: "Title", anchor: {h: "center", v: "margin-top", dx: 0, dy: 0}})];
    const [title] = layerOf(layoutDocument(document).pages[0], "text").items;
    assert.ok(Math.abs(title.box[0] + title.box[2] / 2 - document.page.width / 2) < 1e-3);
  }
});

test("header text pushes the music down, free text does not", () => {
  const firstStaff = changes => {
    const document = createDocument();
    document.freeItems = [textItem("t1", {anchor: {h: "center", v: "margin-top", dx: 0, dy: 20}, ...changes})];
    return layerOf(layoutDocument(document).pages[0], "staves").items[0].box[1];
  };
  assert.equal(firstStaff({role: "free"}), 20);
  assert.ok(firstStaff({role: "title"}) > 40);
  assert.equal(firstStaff({role: "title", text: "  "}), 20);
  assert.equal(firstStaff({role: "title", page: 2}), 20);
});

test("items can repeat on every page", () => {
  const document = createDocument();
  document.page.blankPages = 3;
  document.freeItems = [textItem("t1", {page: "all"}), textItem("t2", {page: "all-but-first"}), textItem("t3", {page: 4})];
  const found = layoutDocument(document).pages.map(page => layerOf(page, "text").items.map(item => item.id).join());
  assert.deepEqual(found, ["t1", "t1,t2", "t1,t2", "t1,t2,t3"]);
});

test("hiding a layer changes neither the layout nor the export", () => {
  const visible = structuredClone(sample("single-staff"));
  const hidden = structuredClone(visible);
  hidden.layers.find(layer => layer.id === "text").visible = false;
  const items = document => layoutDocument(document).pages[0].layers.map(layer => layer.items);
  assert.deepEqual(items(hidden), items(visible));
  const markup = purpose => treeToMarkup(pageToTree(layoutDocument(hidden).pages[0], {purpose}));
  assert.ok(!markup("screen").includes("First Study"));
  assert.ok(markup("export").includes("First Study"));
});

test("problems become warnings", () => {
  assert.deepEqual(layoutDocument(musicalDocument()).warnings, []);
  const document = createDocument();
  document.style.staffDistance = 200;
  document.parts[0].staves.push({id: "s2", clef: "F4"}, {id: "s3", clef: "F4"});
  assert.deepEqual(layoutDocument(document).warnings, ["system-too-tall"]);
});

test("text widths come from the font", () => {
  assert.ok(textWidth("mm", 10) > textWidth("ii", 10));
  assert.ok(Math.abs(textWidth("ab", 10) - textWidth("a", 10) - textWidth("b", 10)) < 1e-9);
  assert.ok(textWidth("漢", 10) > 0);
});

test("SVG output escapes text and respects the security policy", () => {
  const document = createDocument();
  document.freeItems = [textItem("t1", {text: '<script>"&\nsecond line'})];
  const [page] = layoutDocument(document).pages;
  const screen = treeToMarkup(pageToTree(page));
  assert.ok(screen.includes("&lt;script&gt;&quot;&amp;</text>"));
  assert.ok(screen.includes('data-id="t1"'));
  assert.ok(!/ style=| on\w+=/.test(screen));
  const exported = treeToMarkup(pageToTree(page, {purpose: "export"}));
  assert.ok(!exported.includes("data-id") && !exported.includes("pointer-events"));
});

test("model and layout never touch the browser", () => {
  for (const [folder, imports] of [["model", /^\.\/[\w-]+\.js$/], ["layout", /^(\.\/(music\/)?|\.\.\/(data|model)\/)[\w-]+\.js$/],
    ["layout/music", /^(\.\/|\.\.\/|\.\.\/\.\.\/(data|model)\/)[\w-]+\.js$/]])
    for (const file of readdirSync(new URL(`../web/${folder}/`, import.meta.url)).filter(name => name.endsWith(".js"))) {
      const source = read(`../web/${folder}/${file}`).replace(/\/\/.*$/gm, "");
      assert.ok(!/\b(window|localStorage|navigator|querySelector|createElement\w*|getElementById)\b/.test(source), `${folder}/${file}`);
      for (const [, target] of source.matchAll(/from "([^"]+)"/g)) assert.match(target, imports, `${folder}/${file}`);
    }
});
