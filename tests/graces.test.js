import assert from "node:assert/strict";
import test from "node:test";
import {parseDocument, serializeDocument, validateDocument} from "../web/model/document.js";
import {applyOperations} from "../web/model/operations.js";
import {copyNotes, parseFragment, pasteNotes, serializeFragment} from "../web/editor/clipboard.js";
import {selectableIds} from "../web/editor/commands.js";
import {rebar} from "../web/editor/measures.js";
import {moveNotes} from "../web/editor/move.js";
import {addGrace, addToChord, changeAlter, deleteEvents, locate, movePitch, setDuration} from "../web/editor/notes.js";
import {extractPart} from "../web/editor/parts.js";
import {setFingering, setOnNotes, toggleArticulation, toggleSlur} from "../web/editor/signs.js";
import {transpose} from "../web/editor/transpose.js";
import {readMusicXml} from "../web/exchange/musicxml-read.js";
import {writeMusicXml} from "../web/exchange/musicxml-write.js";
import {layoutDocument} from "../web/layout/layout.js";
import {decorate, deepFreeze, pianoScore, randomSource, score, twoVoices} from "./helpers.js";

const change = (document, operations) => {
  const next = deepFreeze(applyOperations(document, operations));
  assert.deepEqual(validateDocument(next), []);
  return next;
};
const pitches = list => (list ?? []).map(({notes}) => notes.map(({step, alter, octave}) => step + ["b", "", "#"][alter + 1] + octave).join("+"));
const event = (document, i) => document.voices.flatMap(voice => voice.events)[i];
const itemsOf = scene => scene.pages.flatMap(page => page.layers.flatMap(layer => layer.items));

test("grace notes are added one after the other, with a slur", () => {
  let document = deepFreeze(score("c5/4 d5/4 r/2|c5/1", {key: 2}));
  let made = addGrace(document, ["e2"], {slash: true});
  document = change(document, made.operations);
  assert.deepEqual([pitches(event(document, 1).grace), event(document, 1).grace[0].slash], [["E5"], true]);
  assert.deepEqual(document.spans.map(({type, from, to}) => [type, from, to]), [["slur", made.ids[0], "e2"]]);
  document = change(document, movePitch(document, made.ids, 1));
  made = addGrace(document, made.ids);
  document = change(document, made.operations);
  assert.deepEqual(pitches(event(document, 1).grace), ["F#5", "G5"]);
  assert.equal(document.spans.length, 1);
  assert.deepEqual(pitches([event(document, 1)]), ["D5"]);
  // After the note, the slur reaches the last of them.
  for (let i = 0, ids = ["e1"]; i < 2; i++) { made = addGrace(document, ids, {list: "after"}); ({ids} = made); document = change(document, made.operations); }
  assert.deepEqual(document.spans.at(-1).to, made.ids[0]);
  assert.throws(() => addGrace(document, ["e3"]), /select the note/);
  // Duration, accidentals and fingering of a grace note alone.
  const [{id}] = event(document, 1).grace;
  document = change(document, setDuration(document, [id], [1, 16]));
  document = change(document, changeAlter(document, [id], -1));
  document = change(document, setFingering(document, id, "3"));
  const [first] = event(document, 1).grace;
  assert.deepEqual([first.dur, first.notes[0].alter, first.notes[0].fingering, event(document, 1).dur], [[1, 16], 0, "3", [1, 4]]);
  assert.ok(selectableIds(document).has(id));
  assert.equal(locate(document, id).event.id, "e2");
  assert.deepEqual(parseDocument(serializeDocument(document)), document);
  // The slur goes with its grace note, and all goes with the main note.
  const without = change(document, deleteEvents(document, event(document, 1).grace.map(item => item.id)));
  assert.deepEqual([event(without, 1).grace, without.spans.length], [undefined, 1]);
  const silent = change(document, deleteEvents(document, ["e1", "e2"]));
  assert.deepEqual([silent.spans, silent.voices.length], [[], 1]);
});

test("ornaments, trill lines and tremolos", () => {
  let document = deepFreeze(score("c5/4 d5/4 r/2"));
  document = change(document, toggleArticulation(document, ["e1"], "trill"));
  document = change(document, setOnNotes(document, ["e1", "e2", "e3"], "trillLine", true));
  document = change(document, setOnNotes(document, ["e2"], "tremolo", 3));
  assert.deepEqual([event(document, 0).articulations, event(document, 1).tremolo, event(document, 2).trillLine], [["trill"], 3, undefined]);
  const items = itemsOf(layoutDocument(document));
  assert.equal(items.filter(item => item.role === "trill-line").length, 1);
  document = change(document, setOnNotes(document, ["e1", "e2"], "trillLine", null));
  document = change(document, deleteEvents(document, ["e2"]));
  assert.equal(event(document, 1).tremolo, undefined);
  for (const wrong of [{tremolo: 5}, {trillLine: 1}, {grace: [{id: "g1", dur: [1, 8], notes: []}]}, {grace: [{id: "e1", dur: [1, 8], notes: [{id: "q1", step: "C", alter: 0, octave: 4}]}]}]) {
    const damaged = structuredClone(document);
    Object.assign(damaged.voices[0].events[0], wrong);
    assert.ok(validateDocument(damaged).length, JSON.stringify(wrong));
  }
});

test("grace notes follow their note", () => {
  const plain = twoVoices("c5/4 d5/4 e5/2|f5/1", "r/1|R");
  let document = deepFreeze(plain);
  document = change(document, addGrace(document, ["e2"]).operations);
  document = change(document, addGrace(document, ["e2"], {list: "after"}).operations);
  // Copy and paste, with new names.
  const {fragment} = copyNotes(document, ["e2"]);
  const pasted = change(document, pasteNotes(document, {measure: "m2", staff: "s1", voice: 1, onset: [0, 1]}, parseFragment(serializeFragment(fragment))).operations);
  const copy = pasted.voices.find(voice => voice.measure === "m2" && voice.voice === 1).events[0];
  assert.deepEqual([pitches(copy.grace), pitches(copy.after), pasted.spans.length], [["E5"], ["E5"], 4]);
  // Transposition takes them along; the other voice too.
  assert.deepEqual(pitches(event(change(document, transpose(document, ["e2"], {steps: 1, semitones: 2})), 1).grace), ["F#5"]);
  const moved = moveNotes(document, ["e2"], {voice: true});
  assert.equal(moved.lost, 0);
  const other = change(document, moved.operations);
  assert.equal(other.voices.find(voice => voice.voice === 2 && voice.measure === "m1").events.find(item => item.notes).grace.length, 1);
  assert.equal(other.spans.length, 2);
  // A single note of a chord leaves them behind.
  const chord = change(document, addToChord(document, "e2", {step: "A", octave: 5}));
  const part = change(chord, moveNotes(chord, [chord.voices[0].events[1].notes[1].id], {voice: true}).operations);
  assert.equal(part.voices.flatMap(voice => voice.events).filter(item => item.grace).length, 1);
  // New barlines and parts keep them.
  const random = randomSource(3);
  for (let round = 0; round < 30; round++) {
    const music = deepFreeze(decorate(pianoScore("c5/4. d5/8 e5/2~|e5/2 f5/4 g5/4|a5/2. g5/4", "c3/1|d3/2 e3/2|R"), random, 3));
    assert.deepEqual(validateDocument(music), []);
    const count = score => score.voices.flatMap(voice => voice.events).reduce((total, item) => total + (item.grace?.length ?? 0) + (item.after?.length ?? 0), 0);
    const next = change(music, rebar(music, "m1", [3, 4]));
    assert.equal(count(next), count(music));
    assert.deepEqual(validateDocument(extractPart(music, "p1")), []);
  }
});

test("slurs of single grace notes, and graces in every voice, stay on the page", () => {
  let document = deepFreeze(score("c5/4 d5/4 e5/2"));
  const made = addGrace(document, ["e2"]);
  document = change(document, made.operations);
  document = change(document, [{op: "remove", path: ["spans", `#${document.spans[0].id}`]}]);
  document = change(document, toggleSlur(document, made.ids));
  assert.deepEqual(document.spans.map(span => [span.from, span.to]), [[made.ids[0], "e2"]]);
  const random = randomSource(11);
  for (let round = 0; round < 40; round++) {
    const music = decorate(twoVoices("c5/4 e5/8 g5/8 a5/2|b5/4. c5/8 d5/2|e5/16 f5/16 g5/16 a5/16 r/4 e5/2|c5/1", "c4/4 e4/4 d4/2|e4/2 d4/2|c4/4 d4/4 e4/4 f4/4|g4/1"), random, 2);
    const scene = layoutDocument(music), drawn = new Set(itemsOf(scene).filter(item => item.role === "note").map(item => item.id));
    for (const item of music.voices.flatMap(voice => voice.events)) for (const {id} of [...item.grace ?? [], ...item.after ?? []]) assert.ok(drawn.has(id), id);
    for (const {box: [x, , w]} of itemsOf(scene).filter(item => item.role === "note")) assert.ok(x >= 15 && x + w <= 195);
  }
});

test("empty measures join in one rest until something happens", () => {
  const document = score("c5/1|R|R|R|time=3/4 R|R|c5/2.|R|R|R");
  const signs = scene => itemsOf(scene).filter(item => item.role === "long-rest").map(item =>
    Number(item.items.filter(child => child.kind === "glyph").map(child => child.name.at(-1)).join("")));
  assert.deepEqual(signs(layoutDocument(document)), []);
  document.style.multiRests = true;
  const scene = layoutDocument(document);
  assert.deepEqual(signs(scene), [3, 2, 3]);
  // Every measure can still be chosen, and has its own number.
  assert.deepEqual(scene.pages.flatMap(page => page.slots.map(slot => slot.measure)).sort(), document.measures.map(({id}) => id).sort());
  document.marks = [{id: "k1", type: "dynamic", measure: "m9", staff: "s1", onset: [0, 1], text: "p"}];
  document.measures[2].repeatEnd = 2;
  assert.deepEqual(signs(layoutDocument(document)), [2, 2]);
  assert.equal(readMusicXml(writeMusicXml(document)).document.style.multiRests, true);
  assert.match(writeMusicXml(document), /<multiple-rest>2<\/multiple-rest>/);
  assert.equal(extractPart(document, "p1").style.multiRests, true);
});
