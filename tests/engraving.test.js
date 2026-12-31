// Placing rules that a review of real pages asked for.
import assert from "node:assert/strict";
import test from "node:test";
import {layoutDocument} from "../web/layout/layout.js";
import {bezier} from "../web/layout/music/marks.js";
import {boxOf} from "../web/layout/music/shapes.js";
import {pianoScore, score, textItem, twoVoices} from "./helpers.js";

const itemsOn = page => page.layers.flatMap(layer => layer.items);
const role = (document, ...names) => layoutDocument(document).pages.flatMap(itemsOn).filter(item => names.includes(item.role));
const right = ([x, , w]) => x + w, bottom = ([, y, , h]) => y + h;
const measures = (source, count) => Array.from({length: count}, () => source).join("|");
const SPACE = 7 / 4;

test("music never covers a line at the foot of the page", () => {
  const document = {...pianoScore(measures("c5/4 d5/4 e5/4 f5/4", 90), measures("c2/8 d2/8 e2/8 f2/8 c2/8 d2/8 e2/8 f2/8", 90))};
  document.parts[0].staves[1].clef = "F4";
  const line = textItem("t9", {role: "copyright", page: "all", text: "All rights\nreserved", anchor: {h: "center", v: "margin-bottom", dx: 0, dy: 0}});
  const {pages} = layoutDocument({...document, freeItems: [line]});
  assert.ok(pages.length > 1);
  for (const page of pages) {
    const [, top] = itemsOn(page).find(item => item.role === "copyright").box;
    const lowest = Math.max(...itemsOn(page).filter(item => ["note", "beam", "staff"].includes(item.role)).map(item => bottom(boxOf(item))));
    assert.ok(lowest < top - 0.9, `${lowest} ${top}`);
  }
});

test("the systems of the last page have air, and those of a full page use all of it", () => {
  const topsOf = page => [...new Set(page.slots.map(slot => slot.box[1]))].sort((a, b) => a - b);
  const gaps = page => topsOf(page).slice(1).map((top, i) => top - topsOf(page)[i] - 7);
  const document = score(measures("c5/8 d5/8 e5/8 f5/8 c5/8 d5/8 e5/8 f5/8", 12));
  const [only] = layoutDocument(document).pages;
  assert.ok(gaps(only).every(gap => gap > document.style.systemDistance * 1.5), gaps(only));
  const {pages} = layoutDocument(score(measures("c5/8 d5/8 e5/8 f5/8 c5/8 d5/8 e5/8 f5/8", 58)));
  assert.equal(pages.length, 2);
  // The last page looks like the one before.
  assert.ok(Math.abs(Math.max(...gaps(pages[0])) - Math.max(...gaps(pages[1]))) < 1, `${gaps(pages[0])} / ${gaps(pages[1])}`);
});

test("a clef inside a measure stands free on both sides", () => {
  const document = {...score("c5/16 d5/16 e5/16 f5/16 g5/16 c5/16 d5/16 e5/16 c5/2"), clefs: [{id: "c1", measure: "m1", staff: "s1", onset: [1, 8], clef: "F4"}]};
  const clef = boxOf(role(document, "clef")[1]);
  const heads = role(document, "note").flatMap(item => item.items.filter(child => child.name?.startsWith("notehead"))).map(boxOf);
  const before = Math.max(...heads.filter(([x]) => x < clef[0]).map(right)), after = Math.min(...heads.map(([x]) => x).filter(x => x > clef[0]));
  assert.ok(clef[0] - before > 0.5 * SPACE && after - right(clef) > 0.35 * SPACE, `${clef[0] - before} ${after - right(clef)}`);
});

test("a second voice without a first is alone on the staff", () => {
  const document = twoVoices("c5/1", "c4/4 d4/4 e4/4 f4/4");
  const stems = score => role(score, "note").filter(item => item.items.some(child => child.name === "noteheadBlack")).map(item => {
    const head = boxOf(item.items.find(child => child.name === "noteheadBlack")), stem = boxOf(item.items.filter(child => child.kind === "line").reduce((a, b) => boxOf(a)[3] > boxOf(b)[3] ? a : b));
    return stem[1] < head[1] - 1 ? "up" : "down";
  });
  assert.deepEqual(stems(document), ["down", "down", "down", "down"]);
  const alone = {...document, voices: document.voices.filter(voice => voice.voice === 2)};
  assert.deepEqual(stems(alone), ["up", "up", "up", "up"]);
  assert.equal(role(alone, "rest").length, 0);
});

test("a long slur clears every head and leaves its notes as little as it can", () => {
  const notes = "a4/8 c6/8 a4/8 e5/8 a4/8 e5/8 a4/8 e5/8", document = {...score(`${notes}|${notes}`), spans: [{id: "x1", type: "slur", from: "e1", to: "e16", side: "up"}]};
  const [slur] = role(document, "slur"), [[, x0, y0], [, x1, y1, x2, y2, x3, y3]] = slur.items[0].d;
  const heads = role(document, "note").flatMap(item => item.items.filter(child => child.name?.startsWith("notehead"))).map(boxOf);
  for (let t = 0.02; t < 0.98; t += 0.002) {
    const x = bezier([x0, x1, x2, x3], t), y = bezier([y0, y1, y2, y3], t);
    for (const [left, top, w] of heads) if (x > left && x < left + w) assert.ok(y < top, `${t}`);
  }
  // The end far from the high note stays near its own.
  assert.ok(boxOf(role(document, "note").at(-1))[1] - y3 < 3.5 * SPACE);
});

test("words keep away from the sign beside them", () => {
  const document = {...score("c5/4 c5/16 d5/16 e5/16 f5/16 c5/2"), marks: [{id: "k1", type: "direction", measure: "m1", staff: "s1", onset: [1, 4], text: "pizz."},
    {id: "k2", type: "dynamic", measure: "m1", staff: "s1", onset: [3, 8], text: "f"}]};
  const [a, b] = role(document, "mark").map(item => item.box).sort((p, q) => p[0] - q[0]);
  assert.ok(b[0] - right(a) > 0.5 * SPACE || bottom(a) < b[1] || bottom(b) < a[1], JSON.stringify([a, b]));
});

test("rests of a first voice clear the notes below, whatever their hooks", () => {
  for (const value of [8, 16, 32, 64]) {
    const document = twoVoices(`r/${value} ${Array(value - 1).fill(`c6/${value}`).join(" ")}`, "c5/1");
    const rest = boxOf(role(document, "rest")[0]), head = boxOf(role(document, "note").flatMap(item => item.items).find(child => child.name === "noteheadWhole"));
    assert.ok(bottom(rest) <= head[1] + 0.01, `${value}: ${bottom(rest)} ${head[1]}`);
  }
});
