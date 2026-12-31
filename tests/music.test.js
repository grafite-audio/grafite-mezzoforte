import assert from "node:assert/strict";
import test from "node:test";
import {validateDocument} from "../web/model/document.js";
import {compare} from "../web/model/fraction.js";
import {contentEnd, keyAlter, measureContexts, restDurations} from "../web/model/music.js";
import {interpret} from "../web/layout/music/interpret.js";
import {planCell} from "../web/layout/music/cells.js";
import {boxOf} from "../web/layout/music/shapes.js";
import {idealSpace} from "../web/layout/music/spacing.js";
import {layoutDocument} from "../web/layout/layout.js";
import {randomSource, score, twoVoices} from "./helpers.js";

const staffOf = (source, options, measure = 0) => interpret(score(source, options)).measures[measure].staves[0].voices[0].events;
const accidentals = (source, options, measure) =>
  staffOf(source, options, measure).map(({notes: [note]}) => note.accidental?.replace("accidental", "") ?? "-").join(" ");
// Beams as text: letters name the groups, "." is an event without a beam.
const beams = (source, options) => {
  const groups = [];
  return staffOf(source, options).map(({beam}) => {
    if (!beam) return ".";
    if (!groups.includes(beam)) groups.push(beam);
    return "abcdefgh"[groups.indexOf(beam)];
  }).join("");
};

test("keys and rests", () => {
  assert.deepEqual([..."FCGDAEB"].map(step => keyAlter(3, step)), [1, 1, 1, 0, 0, 0, 0]);
  assert.deepEqual([..."BEADGCF"].map(step => keyAlter(-2, step)), [-1, -1, 0, 0, 0, 0, 0]);
  assert.deepEqual(restDurations([1, 4], [1, 1], [4, 4]), [[1, 4], [1, 2]]);
  assert.deepEqual(restDurations([1, 16], [1, 2], [4, 4]), [[1, 16], [1, 8], [1, 4]]);
  assert.deepEqual(restDurations([0, 1], [3, 4], [3, 4]), [[1, 4], [1, 4], [1, 4]]);
  assert.equal(restDurations([1, 12], [1, 4], [4, 4]), null);
});

test("accidentals last to the end of the measure, on their own octave", () => {
  assert.equal(accidentals("c#5/4 c#5/4 c5/4 c4/4"), "Sharp - Natural -");
  assert.equal(accidentals("f#4/4 f4/4 f#4/4 bb4/4", {key: 1}), "- Natural Sharp Flat");
  assert.equal(accidentals("c#5/1 | c#5/2 c5/2", {}, 1), "Sharp Natural");
  assert.equal(accidentals("c##5/2 cbb5/2"), "DoubleSharp DoubleFlat");
});

test("beams follow the metre", () => {
  assert.equal(beams("c5/8 c5/8 c5/8 c5/8 c5/8 c5/8 c5/8 c5/8"), "aaaabbbb");
  assert.equal(beams("c5/8 c5/16 c5/16 c5/8 c5/8 c5/4 c5/8 c5/8"), "aaabb.cc");
  assert.equal(beams("c5/8 c5/4 c5/8 r/8 c5/8 c5/8 c5/8"), "....aaa");
  assert.equal(beams("c5/8 c5/8 c5/8 c5/8 c5/8 c5/8", {time: [3, 4]}), "aaaaaa");
  assert.equal(beams("c5/8 c5/8 c5/8 c5/8 c5/8 c5/8", {time: [6, 8]}), "aaabbb");
  assert.equal(beams("c5/8 c5/8 c5/8 c5/8 c5/8 c5/8 c5/8", {time: [7, 8]}), "aabbccc");
  assert.equal(beams("c5/8. c5/16 c5/4 c5/2"), "aa..");
});

test("stems turn at the middle line and agree inside a beam", () => {
  const stems = source => staffOf(source).map(event => event.stem?.[0] ?? "-").join("");
  assert.equal(stems("a4/4 b4/4 c5/4 r/4"), "udd-");
  assert.equal(stems("c4/8 c5/8 f4+f5/4 e4+f5/4 c5/4"), "uuddd");
  assert.equal(stems("c5/1"), "-");
});

test("measures know whether they are full", () => {
  const {measures} = interpret(score("length=1/4 c5/4 | c5/4 | c5/2 c5/1 | | c5/1"));
  assert.deepEqual(measures.map(({staves: [staff]}) => staff.status), ["complete", "incomplete", "overfull", "empty", "complete"]);
  assert.deepEqual(measures.map(measure => measure.number), [0, 1, 2, 3, 4]);
});

test("longer notes get more space", () => {
  const spaces = [1 / 8, 1 / 4, 1 / 2, 1].map(duration => idealSpace(duration, 1 / 8));
  [2.4, 3.6, 4.8, 6].forEach((expected, i) => assert.ok(Math.abs(spaces[i] - expected) < 1e-9));
  assert.ok(idealSpace(1 / 16, 1 / 8) < 2.4);
});

// Random but valid music, to look for collisions and misplaced systems.
function randomText(random, measures, lowest = 21, range = 28) {
  const values = [[1, "1"], [2, "2"], [4, "4"], [4, "4"], [8, "8"], [8, "8"], [16, "16"], [32, "32"]];
  return Array.from({length: measures}, () => {
    let left = 32;
    const words = [];
    while (left) {
      const [value, name] = values[random(values.length)];
      if (32 / value > left) continue;
      left -= 32 / value;
      // One to four notes, all on different lines or spaces.
      const lines = new Set(Array.from({length: random(3) ? 1 : 2 + random(3)}, () => lowest + random(range)));
      const chord = [...lines].map(line => "cdefgab"[line % 7] + ["", "", "", "#", "b"][random(5)] + Math.floor(line / 7)).join("+");
      words.push(`${random(6) ? chord : "r"}/${name}`);
    }
    return words.join(" ");
  }).join(" | ");
}
const randomOptions = random => ({key: random(15) - 7, clef: ["G2", "F4", "C3", "C4"][random(4)]});
const randomScore = (random, measures) => score(randomText(random, measures), randomOptions(random));
const overlap = ([ax, ay, aw, ah], [bx, by, bw, bh], slack) =>
  ax + aw > bx + slack && bx + bw > ax + slack && ay + ah > by + slack && by + bh > ay + slack;

test("random music has no collisions and stays on the page", () => {
  const random = randomSource(7);
  for (let round = 0; round < 25; round++) {
    const document = randomScore(random, 32);
    assert.deepEqual(validateDocument(document), []);
    const scene = layoutDocument(document);
    assert.deepEqual(scene.warnings, []);
    let drawn = 0;
    for (const page of scene.pages) {
      const layer = id => page.layers.find(layer => layer.id === id).items;
      const events = layer("music").filter(item => item.role === "note" || item.role === "rest");
      const signs = layer("music").filter(item => ["clef", "key", "time"].includes(item.role)).map(boxOf);
      drawn += events.length;
      const shapes = events.flatMap(event => event.items
        .filter(item => item.kind === "glyph" && !item.name.startsWith("flag")).map(item => ({event, box: boxOf(item)})));
      shapes.forEach((shape, i) => {
        for (const other of shapes.slice(i + 1, i + 12))
          if (other.event !== shape.event) assert.ok(!overlap(shape.box, other.box, 0.01), `round ${round}: ${shape.event.id} and ${other.event.id}`);
        for (const sign of signs) assert.ok(!overlap(shape.box, sign, 0.01), `round ${round}: ${shape.event.id} and a sign`);
      });
      const barlines = layer("staves").filter(item => item.role === "barline").map(boxOf);
      for (const {event, box} of shapes)
        for (const barline of barlines) assert.ok(!overlap(box, barline, 0.01), `round ${round}: ${event.id} and a barline`);
      for (const {box: [x, y, w, h], id} of events)
        assert.ok(x >= 15 && x + w <= 195 && y > 0 && y + h < 297, `round ${round}: ${id} is off the page`);
      // Systems do not run into each other, whatever the ledger lines. They may
      // interlock, so the shapes are compared one by one.
      const rows = [...new Set(page.slots.map(slot => slot.box[1]))];
      const systems = rows.map(top => {
        const ids = new Set(page.slots.filter(slot => slot.box[1] === top).flatMap(slot => slot.events.map(event => event.id)));
        return events.filter(event => ids.has(event.id)).flatMap(event => event.items.map(boxOf));
      });
      for (let i = 1; i < systems.length; i++)
        for (const box of systems[i - 1]) for (const other of systems[i])
          assert.ok(!overlap(box, other, 0.01), `round ${round}: systems overlap`);
    }
    assert.equal(drawn, document.voices.reduce((total, voice) => total + voice.events.length, 0));
  }
});

test("two voices take opposite sides and never collide", () => {
  const random = randomSource(5);
  for (let round = 0; round < 60; round++) {
    // Ranges that overlap by an octave, so that voices often meet and cross.
    const document = twoVoices(randomText(random, 16, 30, 14), randomText(random, 16, 24, 14), {key: random(15) - 7});
    assert.deepEqual(validateDocument(document), []);
    const scene = layoutDocument(document);
    assert.deepEqual(scene.warnings, []);
    for (const page of scene.pages) {
      const events = page.layers.flatMap(layer => layer.items).filter(item => item.role === "note" || item.role === "rest");
      const shapes = events.flatMap(event => event.items.filter(item => item.kind === "glyph" && !item.name.startsWith("flag"))
        .map(item => ({event, item, box: boxOf(item)})));
      shapes.forEach((shape, i) => {
        for (const other of shapes.slice(i + 1)) {
          if (other.event === shape.event || !overlap(shape.box, other.box, 0.01)) continue;
          // Voices may share a head, and a second lets the heads touch.
          const heads = [shape, other].every(({item}) => item.name.startsWith("notehead"));
          const same = shape.item.name === other.item.name && Math.abs(shape.box[0] - other.box[0]) < 0.01 && Math.abs(shape.box[1] - other.box[1]) < 0.01;
          assert.ok(same || (heads && Math.abs(shape.box[1] - other.box[1]) > 0.8),
            `round ${round}: ${shape.item.name} of ${shape.event.id} and ${other.item.name} of ${other.event.id}`);
        }
      });
    }
  }
});

test("rules for two voices", () => {
  const events = (upper, lower) => interpret(twoVoices(upper, lower)).measures[0].staves[0].voices.map(voice => voice.events);
  const cell = (upper, lower) => planCell(events(upper, lower).map(voice => voice[0])).plans;
  assert.deepEqual(events("c4/4 c5/2.", "c6/4 c4/2.").map(voice => voice.map(event => event.stem).join()), ["up,up", "down,down"]);
  assert.deepEqual(cell("e5/1", "c4/1").map(plan => plan.shift), [0, 0]);
  const [upper, lower] = cell("c5/2 r/2", "b4/2 r/2");
  assert.ok(upper.shift === 0 && Math.abs(upper.stemX - lower.stemX) < 1e-9, "the stems of a second meet");
  assert.deepEqual(cell("c5/4 r/2.", "c5/4 r/2.").map(plan => plan.shift), [0, 0]);
  assert.ok(cell("c5/2 r/2", "c5/4 r/2.")[1].shift > 1);
  assert.ok(cell("a4/4 r/2.", "c5/4 r/2.")[0].shift > 1);
  const rests = cell("r/4 c5/2.", "r/4 c4/2.");
  assert.ok(rests[0].position === 4 && rests[1].omitted, "equal rests become one");
  assert.ok(cell("r/4 c5/2.", "a5/4 c4/2.")[0].position >= 16);
  // An accidental in one voice holds in the other.
  const [, second] = events("c#5/4 r/2.", "r/2 c5/4 c5/4");
  assert.deepEqual(second.map(({notes: [note]}) => note?.accidental ?? null), [null, "accidentalNatural", null]);
  // Hidden rests leave the first voice as it is.
  const document = twoVoices("c5/1", "r/1");
  document.voices[1].events[0].hidden = true;
  assert.equal(interpret(document).measures[0].staves[0].two, false);
});

test("brackets join parts, and their barlines only when asked", () => {
  const document = score("c5/1");
  document.parts = ["p1", "p2", "p3"].map((id, i) => ({id, name: "", staves: [{id: `s${i + 1}`, clef: "G2"}]}));
  const bars = groups => itemsOf(layoutDocument({...document, groups}), "barline").length;
  const single = 2;   // a final barline has two strokes
  assert.equal(bars([]), 3 * single);
  assert.equal(bars([{id: "g1", from: "p1", to: "p2", barlines: true}]), 2 * single);
  assert.equal(bars([{id: "g1", from: "p1", to: "p3", barlines: false}]), 3 * single);
  assert.equal(itemsOf(layoutDocument({...document, groups: [{id: "g1", from: "p1", to: "p3", barlines: true}]}), "bracket").length, 1);
  assert.equal(validateDocument({...document, groups: [{id: "g1", from: "p2", to: "p1", barlines: true}]}).length, 1);
});

test("every system but a short last one reaches the margin", () => {
  const scene = layoutDocument(randomScore(randomSource(3), 40));
  const slots = scene.pages.flatMap(page => page.slots.map(slot => ({...slot, page: page.number})));
  const ends = new Map();
  for (const {box: [x, y, w], page} of slots) ends.set(`${page} ${y}`, Math.max(ends.get(`${page} ${y}`) ?? 0, x + w));
  // The slot ends at the left edge of a single barline, 0.28 mm wide.
  for (const end of [...ends.values()].slice(0, -1)) assert.ok(Math.abs(end + 0.28 - 190) < 0.002, String(end));
});

test("events that start together line up across staves", () => {
  const document = score("c5/4 c5/4 c5/2");
  document.parts = [{id: "p1", name: "Piano", staves: [{id: "s1", clef: "G2"}, {id: "s2", clef: "F4"}]}];
  document.voices.push({id: "v9", measure: "m1", staff: "s2", voice: 1, events: ["C", "D", "E", "F", "G", "A", "B", "C"].map((step, i) =>
    ({id: `x${i}`, dur: [1, 8], notes: [{id: `y${i}`, step, alter: 0, octave: 3}]}))});
  assert.deepEqual(validateDocument(document), []);
  const [upper, lower] = layoutDocument(document).pages[0].slots;
  const at = (slot, onset) => slot.events.find(event => compare(event.onset, onset) === 0).x;
  for (const onset of [[0, 1], [1, 4], [1, 2]]) assert.equal(at(upper, onset), at(lower, onset));
});

const itemsOf = (scene, role) => scene.pages.flatMap(page => page.layers.flatMap(layer => layer.items)).filter(item => item.role === role);

test("silent measures are drawn as whole rests", () => {
  const scene = layoutDocument(score(" | c5/1 | R | "));
  assert.equal(itemsOf(scene, "rest").length, 3);
  assert.deepEqual(scene.warnings, []);
});

test("tied notes repeat no accidental, later ones do", () => {
  assert.equal(accidentals("c#5/1~ | c#5/2 c#5/2", {}, 1), "- Sharp");
  assert.equal(accidentals("c#5/1~ | c#5/2 c5/2", {}, 1), "- -");
});

test("ties are drawn once, or in two halves over a system break", () => {
  assert.equal(itemsOf(layoutDocument(score("c5/2~ c5/2 | c4+e4/2~ c4+e4/2")), "tie").length, 3);
  const scene = layoutDocument(score(Array(30).fill("c5/4 d5/4 e5/2~").join(" | ").replaceAll("c5/4 d5/4", "e5/4 d5/4")));
  const systems = new Set(scene.pages.flatMap(page => page.slots.map(slot => slot.box[1]))).size;
  assert.ok(systems > 3);
  assert.equal(itemsOf(scene, "tie").length, 29 + systems - 1);
  // Ties between different pitches are ignored.
  const wrong = score("c5/2~ c5/2");
  wrong.voices[0].events[1].notes[0].step = "D";
  assert.equal(itemsOf(layoutDocument(wrong), "tie").length, 0);
});

test("tuplets show a number, and a bracket unless a beam joins them", () => {
  const drawn = source => itemsOf(layoutDocument(score(source)), "tuplet").map(({items}) =>
    items.filter(item => item.kind === "glyph").map(item => item.name.slice(6)).join("") + (items.some(item => item.kind === "line") ? "[]" : ""));
  assert.deepEqual(drawn("{3:2 c5/8 d5/8 e5/8 } {3:2 c5/4 d5/8 } {3:2 r/8 c5/8 d5/8 } {6:4 c5/16 c5/16 c5/16 c5/16 c5/16 c5/16 }"), ["3", "3[]", "3[]", "6"]);
  assert.equal(beams("{3:2 c5/8 d5/8 e5/8 } {3:2 c5/8 d5/8 e5/8 } c5/8 c5/8 c5/8 c5/8"), "aaabbbcccc");
});

test("a measure too full for the page is squeezed and reported", () => {
  const scene = layoutDocument(score(Array(99).fill("c#5/64").join(" "), {time: [99, 64]}));
  assert.deepEqual(scene.warnings, ["measure-too-wide"]);
});

test("contexts carry time and key forward", () => {
  const contexts = measureContexts(score("c5/1 | key=2 c5/1 | time=3/4 c5/2. | c5/2."));
  assert.deepEqual(contexts.map(({key}) => key), [0, 2, 2, 2]);
  assert.deepEqual(contexts.map(({length}) => length), [[1, 1], [1, 1], [3, 4], [3, 4]]);
  assert.deepEqual(contentEnd([]), [0, 1]);
});
