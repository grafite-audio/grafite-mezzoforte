import assert from "node:assert/strict";
import test from "node:test";
import {createDocument, parseDocument, validateDocument} from "../web/model/document.js";
import {add, compare} from "../web/model/fraction.js";
import {contentEnd, measureContexts} from "../web/model/music.js";
import {applyOperations} from "../web/model/operations.js";
import {copyNotes, cutNotes, parseFragment, pasteNotes, serializeFragment} from "../web/editor/clipboard.js";
import {moveNotes} from "../web/editor/move.js";
import {eventsAt, tracksOf} from "../web/editor/notes.js";
import {moveEnd} from "../web/editor/signs.js";
import {INTERVALS, transpose, transposeChord, transposePitch} from "../web/editor/transpose.js";
import {layoutDocument} from "../web/layout/layout.js";
import {deepFreeze, pianoScore, randomSource, read, score, twoVoices} from "./helpers.js";

const run = (document, operations) => {
  const result = applyOperations(deepFreeze(document), operations);
  assert.deepEqual(validateDocument(result), []);
  return result;
};
const show = (document, staff = "s1", voice = 1) => measureContexts(document).map(context =>
  eventsAt(document, context, {staff, voice}).map(({event}) => (event.notes ?? []).map(note =>
    note.step.toLowerCase() + ({1: "#", 2: "##", "-1": "b", "-2": "bb"}[note.alter] ?? "") + note.octave).join("+") + (event.rest ? "r" : "") +
    (event.dur ? "/" + event.dur.join(":") : "") + (event.tuplet ? "t" : "") +
    (document.spans.some(span => span.type === "tie" && event.notes?.some(note => note.id === span.from)) ? "~" : "")).join(" ") || "-").join(" | ");
// Copies through text, as the browser does.
const copy = (document, ids) => parseFragment(serializeFragment(copyNotes(deepFreeze(document), ids).fragment));
const at = (measure, onset = [0, 1], staff = "s1", voice = 1) => ({measure, staff, voice, onset});
const paste = (document, place, fragment) => run(document, pasteNotes(deepFreeze(document), place, fragment).operations);
const mark = (id, type, text, measure = "m1", onset = [0, 1], staff = "s1") => ({id, type, text, measure, staff, onset});
const event = (document, id) => document.voices.flatMap(voice => voice.events).find(item => item.id === id);

test("pasting replaces a stretch and leaves the rest alone", () => {
  const document = score("c5/4 d#5/8 e5/8 f5/2|g4/4 a4/4 b4/4 c5/4");
  const pasted = paste(document, at("m2", [1, 4]), copy(document, ["e2", "e3"]));
  assert.equal(show(pasted), "c5/1:4 d#5/1:8 e5/1:8 f5/1:2 | g4/1:4 d#5/1:8 e5/1:8 b4/1:4 c5/1:4");
  const {next, ids} = pasteNotes(document, at("m2", [3, 4]), copy(document, ["e1"]));
  assert.deepEqual(next, at(null));
  assert.equal(ids.length, 1);
});

test("notes over a barline are divided and tied, and measures are added", () => {
  const document = score("c5/2 d5/2");
  const pasted = paste(document, at("m1", [1, 4]), copy(document, ["e1", "e2"]));
  assert.equal(show(pasted), "r/1:4 c5/1:2 d5/1:4~ | d5/1:4 r/1:4 r/1:2");
  assert.equal(show(paste(createDocument(), at(null), copy(document, ["e1", "e2"]))), "c5/1:2 d5/1:2");
});

test("moments between copied notes become rests", () => {
  const document = score("c5/4 d5/4 e5/4 f5/4|g4/1");
  assert.equal(show(paste(document, at("m2"), copy(document, ["e1", "e3"]))).split(" | ")[1], "c5/1:4 r/1:4 e5/1:4 r/1:4");
});

test("signs go along with copied notes", () => {
  const document = score("c5/4 d5/4 e5/4~ e5/4|R|R");
  Object.assign(document.voices[0].events[0], {articulations: ["accent"], lyrics: [{verse: 1, text: "la"}]});
  document.voices[0].events[1].notes[0].fingering = "2";
  document.spans.push({id: "x9", type: "slur", from: "e1", to: "e3"});
  document.marks = [{id: "k9", type: "crescendo", measure: "m1", staff: "s1", onset: [1, 4], until: {measure: "m1", onset: [1, 1]}}, mark("k1", "dynamic", "mf"), mark("k2", "chord", "C7", "m1", [1, 4]), {...mark("k3", "tempo", "Allegro")}, mark("k4", "dynamic", "p", "m2")];
  const pasted = paste(document, at("m2"), copy(document, ["e1", "e2", "e3", "e4"]));
  const [first, second] = pasted.voices.find(voice => voice.measure === "m2").events;
  assert.deepEqual([first.articulations, first.lyrics, second.notes[0].fingering], [["accent"], [{verse: 1, text: "la"}], "2"]);
  assert.deepEqual(pasted.spans.map(span => span.type).sort(), ["slur", "slur", "tie", "tie"]);
  // The dynamic replaces the one that was there; the tempo stays where it was.
  assert.deepEqual(pasted.marks.filter(item => item.measure === "m2").map(item => item.text ?? item.until.onset.join("/")).sort(), ["1/1", "C7", "mf"]);
  // Only part of a chord takes no marks along.
  const chord = score("c5+e5/2 r/2");
  chord.marks = [mark("k1", "dynamic", "f")];
  assert.deepEqual(copyNotes(chord, ["n1"]).fragment.marks, []);
  assert.equal(show(paste(chord, at("m1", [1, 2]), copy(chord, ["n1"]))), "c5+e5/1:2 c5/1:2");
});

test("a divided note keeps its signs at the right end", () => {
  const document = score("c5/2 d5/2|R");
  document.voices[0].events[0].articulations = ["accent", "fermata"];
  document.spans.push({id: "x1", type: "slur", from: "e1", to: "e2"});
  const pasted = paste(document, at("m1", [3, 4]), copy(document, ["e1", "e2"]));
  const [head] = pasted.voices.find(voice => voice.measure === "m1").events.slice(-1);
  const [tail, last] = pasted.voices.find(voice => voice.measure === "m2").events;
  assert.deepEqual([head.articulations, tail.articulations], [["accent"], ["fermata"]]);
  const slur = pasted.spans.find(span => span.type === "slur");
  assert.deepEqual([slur.from, slur.to], [head.id, last.id]);
});

test("tuplets are copied whole and never cross a barline", () => {
  const document = score("{3:2 c5/8 d5/8 e5/8 } f5/4 g5/2|R");
  const fragment = copy(document, ["e2"]);
  assert.deepEqual(fragment.length, [1, 4]);
  const pasted = paste(document, at("m1", [1, 2]), fragment);
  assert.equal(show(pasted), "c5/1:8t d5/1:8t e5/1:8t f5/1:4 c5/1:8t d5/1:8t e5/1:8t r/1:4 | r");
  assert.equal(new Set(pasted.voices[0].events.map(item => item.tuplet).filter(Boolean)).size, 2);
  assert.throws(() => pasteNotes(document, at("m1", [7, 8]), fragment), /cross a barline/);
  assert.throws(() => pasteNotes(document, at("m1", [1, 12]), fragment), /inside a tuplet/);
});

test("several voices and staves", () => {
  const piano = pianoScore("c5/2 d5/2|R", "c3/4 d3/4 e3/2|R");
  const all = piano.voices.filter(voice => voice.measure === "m1").flatMap(voice => voice.events.map(item => item.id));
  const pasted = paste(piano, at("m2"), copy(piano, all));
  assert.equal(show(pasted).split(" | ")[1], "c5/1:2 d5/1:2");
  assert.equal(show(pasted, "s2").split(" | ")[1], "c3/1:4 d3/1:4 e3/1:2");
  assert.throws(() => pasteNotes(piano, at("m2", [0, 1], "s2"), copy(piano, all)), /need 2 staves/);
  const two = twoVoices("e5/1|R", "c4/2 d4/2|R");
  const both = two.voices.filter(voice => voice.measure === "m1").flatMap(voice => voice.events.map(item => item.id));
  assert.equal(show(paste(two, at("m2"), copy(two, both)), "s1", 2).split(" | ")[1], "c4/1:2 d4/1:2");
  // One voice goes where the insertion point is.
  assert.equal(show(paste(two, at("m2", [0, 1], "s1", 2), copy(two, ["e1"])), "s1", 2).split(" | ")[1], "e5/1:1");
});

test("cutting takes the marks that no other note needs", () => {
  const document = twoVoices("c5/4 d5/4 r/2", "e4/4 r/4 r/2");
  document.marks = [mark("k1", "dynamic", "p"), mark("k2", "dynamic", "f", "m1", [1, 4])];
  const cut = run(document, cutNotes(document, copyNotes(document, ["e1", "e2"])));
  assert.deepEqual(cut.marks.map(item => item.id), ["k1"]);
  assert.equal(show(cut), "-");
});

test("other text and damaged fragments are refused", () => {
  assert.equal(parseFragment("hello"), null);
  assert.equal(parseFragment('{"format": "grafite.mezzoforte"}'), null);
  const good = copyNotes(score("c5/4 {3:2 d5/8 e5/8 f5/8 } g5/2"), ["e1", "e2", "e5"]).fragment;
  assert.ok(parseFragment(JSON.stringify(good)));
  const broken = change => { const value = structuredClone(good); change(value); return () => parseFragment(JSON.stringify(value)); };
  for (const change of [f => { f.tracks = null; }, f => { f.length = [1, 0]; }, f => { f.length = [1e9, 1]; }, f => { f.tracks[0].items[0].onset = [1, 8]; },
    f => { f.tracks[0].items[0].event.notes = []; }, f => { f.tracks[0].staff = -1; }, f => { f.tracks[0].staff = 1e9; }, f => { f.spans = [{id: "x1", type: "slur", from: "a", to: "b"}]; },
    f => { f.tracks[0].items[0].event = {id: "e1", rest: "measure"}; }, f => { f.marks = [{id: "k", type: "tempo", text: "x", staff: 0, onset: [0, 1]}]; }])
    assert.throws(broken(change), /damaged/);
  assert.throws(broken(f => { f.version = 1; }), /another version/);
});

test("intervals keep their written name", () => {
  const up = (name, step, alter = 0, octave = 4) => {
    const [, steps, semitones] = INTERVALS.find(([label]) => label === name);
    const result = transposePitch({step, alter, octave}, {steps, semitones});
    return result.step + result.alter + result.octave;
  };
  assert.equal(up("Minor third", "A"), "C05");
  assert.equal(up("Major third", "E"), "G14");
  assert.equal(up("Augmented fourth", "F"), "B04");
  assert.equal(up("Diminished fifth", "F"), "C-15");
  assert.equal(up("Octave", "B", -1), "B-15");
  assert.equal(up("Major third", "B", 2), "E15");      // three sharps on D become one on E
  assert.throws(() => up("Octave", "D", 0, 7), /range/);
  assert.equal(transposeChord("Bb7", {steps: 1, semitones: 2}), "C7");
  assert.equal(transposeChord("F#m7b5/A", {steps: 2, semitones: 3}), "Am7b5/C");
  assert.equal(transposeChord("N.C.", {steps: 1, semitones: 2}), "N.C.");
});

test("a whole piece changes key, and very sharp keys change name", () => {
  const document = score("d5/4 f#5/4 a5/2|key=5 b4/2 d#5/2", {key: 2});
  document.marks = [mark("k1", "chord", "D"), mark("k2", "chord", "B/F#", "m2")];
  const up = run(document, transpose(document, null, {steps: 1, semitones: 2}, {keys: true}));
  assert.deepEqual(up.measures.map(measure => measure.key), [4, 7]);
  assert.equal(show(up), "e5/1:4 g#5/1:4 b5/1:2 | c#5/1:2 e#5/1:2");
  assert.deepEqual(up.marks.map(item => item.text), ["E", "C#/G#"]);
  const higher = run(document, transpose(document, null, {steps: 2, semitones: 4}, {keys: true}));
  assert.deepEqual(higher.measures.map(measure => measure.key), [6, -3]);
  assert.equal(show(higher).split(" | ")[1], "eb5/1:2 g5/1:2");
  const same = run(up, transpose(up, null, {steps: -1, semitones: -2}, {keys: true}));
  assert.deepEqual(same, document);
});

test("a selection keeps the key, and tied notes stay together", () => {
  const document = score("c5/2 e5/2~|e5/1");
  document.marks = [mark("k1", "chord", "C"), mark("k2", "chord", "Em", "m1", [1, 2])];
  const moved = run(document, transpose(document, ["e2"], {steps: 1, semitones: 2}));
  assert.equal(show(moved), "c5/1:2 f#5/1:2~ | f#5/1:1");
  assert.deepEqual([moved.marks.map(item => item.text), moved.measures[0].key], [["C", "F#m"], 0]);
  // Over a change of key, where the second key takes another name.
  const over = score("key=5 b4/1~|key=6 b4/1");
  const up = run(over, transpose(over, null, {steps: 0, semitones: 1}, {keys: true}));
  assert.equal(new Set(up.voices.map(voice => voice.events[0].notes[0].step)).size, 1);
});

test("notes move to the other voice and back", () => {
  const document = score("c5/4 d5/4 e5/2");
  document.voices[0].events[1].articulations = ["staccato"];
  document.spans.push({id: "x1", type: "slur", from: "e1", to: "e2"});
  const {operations, ids, lost} = moveNotes(document, ["e2"], {voice: true});
  const moved = run(document, operations);
  assert.deepEqual([show(moved), show(moved, "s1", 2), ids, lost], ["c5/1:4 r/1:4 e5/1:2", "r/1:4 d5/1:4 r/1:2", ["e2"], 0]);
  assert.deepEqual(event(moved, "e2").articulations, ["staccato"]);
  assert.equal(moved.spans.length, 1);
  assert.equal(show(run(moved, moveNotes(moved, ["e2"], {voice: true}).operations)), show(document));
  assert.throws(() => moveNotes(moved, [moved.voices[0].events[1].id], {voice: true}), /select the notes/);
});

test("notes join notes of the same length, and nothing is lost", () => {
  const document = twoVoices("c5+e5/2 g5/2", "a4/2 b4/4 c5/4");
  const joined = run(document, moveNotes(document, ["n1"], {voice: true}).operations);
  assert.deepEqual([show(joined), show(joined, "s1", 2)], ["e5/1:2 g5/1:2", "a4+c5/1:2 b4/1:4 c5/1:4"]);
  assert.throws(() => moveNotes(document, ["e2"], {voice: true}), /other lengths there, in measure 1/);
  // With both selected, the voices change places.
  const every = document.voices.flatMap(voice => voice.events.map(item => item.id));
  const swapped = run(document, moveNotes(document, every, {voice: true}).operations);
  assert.deepEqual([show(swapped), show(swapped, "s1", 2)], [show(document, "s1", 2), show(document)]);
  const same = twoVoices("c5/1", "c5/1");
  assert.throws(() => moveNotes(same, ["e1"], {voice: true}), /already has/);
});

test("notes move between staves with what belongs to them", () => {
  const piano = pianoScore("c4/2 e4/2~|e4/1", "R|R");
  piano.spans.push({id: "x7", type: "slur", from: "e1", to: "e3"});
  const {operations, lost} = moveNotes(piano, ["e2"], {staff: 1});
  const moved = run(piano, operations);
  assert.deepEqual([show(moved), show(moved, "s2")], ["c4/1:2 r/1:2 | -", "r/1:2 e4/1:2~ | e4/1:1"]);
  assert.deepEqual([lost, moved.spans.map(span => span.type)], [1, ["tie"]]);
  assert.throws(() => moveNotes(piano, ["e1"], {staff: -1}), /no staff above/);
  assert.throws(() => moveNotes(moved, ["e2"], {staff: 1}), /no staff below/);
});

test("notes of a tuplet take the tuplet with them", () => {
  const document = score("{3:2 c5/8 d5/8 e5/8 } f5/4 g5/2");
  const moved = run(document, moveNotes(document, ["e2"], {voice: true}).operations);
  assert.equal(show(moved), "c5/1:8t r/1:8t e5/1:8t f5/1:4 g5/1:2");
  assert.equal(show(moved, "s1", 2), "r/1:8t d5/1:8t r/1:8t r/1:4 r/1:2");
  const all = run(moved, moveNotes(moved, ["e1", "e3"], {voice: true}).operations);
  assert.equal(show(all), "r/1:4 f5/1:4 g5/1:2");
  assert.equal(show(all, "s1", 2), "c5/1:8t d5/1:8t e5/1:8t r/1:4 r/1:2");
});

test("the ends of slurs move", () => {
  let document = score("c5/4 d5/4 r/4 e5/4|f5/1");
  document.spans.push({id: "x1", type: "slur", from: "e1", to: "e2"});
  document = run(document, moveEnd(document, "x1", "to", 1));      // over the rest
  assert.equal(document.spans[0].to, "e4");
  document = run(document, moveEnd(document, "x1", "to", 1));
  assert.equal(document.spans[0].to, "e5");
  assert.throws(() => moveEnd(document, "x1", "to", 1), /no more notes/);
  document = run(document, moveEnd(document, "x1", "from", 1));
  document = run(document, moveEnd(document, "x1", "from", 1));
  assert.throws(() => moveEnd(document, "x1", "from", 1), /two notes/);
});

test("random copies, moves and transpositions keep the score sound", () => {
  const random = randomSource(5);
  const sources = ["small-waltz", "small-study", "twinkle"].map(name => parseDocument(read(`../web/samples/${name}.mezzo`)));
  const count = document => document.voices.reduce((total, voice) => total + voice.events.reduce((sum, item) => sum + (item.notes?.length ?? 0), 0), 0);
  let done = 0;
  for (let i = 0; i < 600; i++) {
    if (i % 60 === 0) sources[i / 60 % 3] = parseDocument(read(`../web/samples/${["small-waltz", "small-study", "twinkle"][i / 60 % 3]}.mezzo`));
    const which = random(3), document = deepFreeze(sources[which]);
    const events = document.voices.flatMap(voice => voice.events);
    const from = random(events.length);
    const ids = events.slice(from, from + 1 + random(12)).map(item => item.notes && !random(4) ? item.notes[random(item.notes.length)].id : item.id);
    const context = measureContexts(document)[random(document.measures.length)];
    const track = tracksOf(document)[random(tracksOf(document).length)];
    const place = {measure: random(20) ? context.id : null, ...track, onset: [[0, 1], [1, 4], [1, 8], [3, 8]][random(4)]};
    try {
      const action = random(6);
      let next;
      if (action < 2) next = paste(document, place, copy(document, ids));
      else if (action === 2) next = run(document, cutNotes(document, copyNotes(document, ids)));
      else if (action === 3) { const [, steps, semitones] = INTERVALS[random(INTERVALS.length)]; const sign = random(2) ? 1 : -1;
        next = run(document, transpose(document, random(3) ? ids : null, {steps: steps * sign, semitones: semitones * sign}, {keys: Boolean(random(2))})); }
      else {
        next = run(document, moveNotes(document, ids, action === 4 ? {voice: true} : {staff: random(2) ? 1 : -1}).operations);
        assert.equal(count(next), count(document));
      }
      for (const item of measureContexts(next)) for (const voice of tracksOf(next)) {
        const items = eventsAt(next, item, voice);
        if (items.length) assert.equal(compare(contentEnd(items), item.length), 0, `step ${i}`);
      }
      assert.ok(next.spans.length < 200);
      if (i % 5 === 0) layoutDocument(next);
      sources[which] = next;
      done++;
    } catch (error) {
      if (!/inside a tuplet|cross a barline|other lengths|already has|no staff|select the notes|need \d staves|too full|range of a piano|unfinished tuplet|cannot be divided/.test(error.message)) throw error;
    }
  }
  assert.ok(done > 300, `only ${done} changes`);
  assert.deepEqual(add([1, 2], [1, 2]), [1, 1]);
});
