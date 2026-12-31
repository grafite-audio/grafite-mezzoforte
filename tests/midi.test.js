import assert from "node:assert/strict";
import test from "node:test";
import {validateDocument} from "../web/model/document.js";
import {measureContexts, noteAtPosition, spell, spellChord, staffList, timeline, voiceFinder} from "../web/model/music.js";
import {readMidiFile} from "../web/exchange/midi-file.js";
import {openMidi, writeMidi} from "../web/exchange/midi-read.js";
import {layoutDocument} from "../web/layout/layout.js";
import {createDocument} from "../web/model/document.js";
import {History} from "../web/model/history.js";
import {enterEvent} from "../web/editor/notes.js";
import {applyOperations} from "../web/model/operations.js";
import {NoteInput} from "../web/editor/note-input.js";
import {parseDocument} from "../web/model/document.js";
import {pianoScore, randomSource, read, score} from "./helpers.js";

const DIVISION = 480;
const variable = value => { const bytes = [value & 127]; while (value >>= 7) bytes.unshift(value & 127 | 128); return bytes; };
const number = (value, count) => Array.from({length: count}, (_, i) => value >> 8 * (count - 1 - i) & 255);
const chunk = (name, bytes) => [...Buffer.from(name), ...number(bytes.length, 4), ...bytes];
// tracks: [{name, channel, program, events: [[time, bytes]]}]
function midiFile(tracks, format = 1) {
  return Uint8Array.from([...chunk("MThd", [...number(format, 2), ...number(tracks.length, 2), ...number(DIVISION, 2)]),
    ...tracks.flatMap(events => {
      let now = 0;
      const sorted = events.map((event, i) => [...event, i]).sort((a, b) => a[0] - b[0] || rank(a[1]) - rank(b[1]) || a[2] - b[2]);
      return chunk("MTrk", [...sorted.flatMap(([time, bytes]) => { const wait = variable(time - now); now = time; return [...wait, ...bytes]; }), 0, 0xFF, 0x2F, 0]);
    })]);
}
// Settings first, then the ends, then the starts.
const rank = ([status]) => status >= 0xC0 ? 0 : status >> 4;
const meta = (type, ...data) => [0xFF, type, data.length, ...data];
const note = (start, length, pitch, {channel = 0, gate = 1, shift = 0} = {}) => [[start + shift, [0x90 | channel, pitch, 80]], [Math.round(start + shift + length * gate), [0x80 | channel, pitch, 0]]];
const pitchOf = ({step, alter, octave}) => 12 * (octave + 1) + {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11}[step] + alter;

// Every sound of a score as "staff start length pitch", with tied notes joined.
function sounds(document) {
  const starts = new Map(), previous = new Map(document.spans.filter(span => span.type === "tie").map(({from, to}) => [to, from])), notes = new Map();
  let time = 0;
  for (const context of measureContexts(document)) { starts.set(context.id, time); time += context.length[0] / context.length[1]; }
  const find = voiceFinder(document);
  for (const {id} of document.measures) staffList(document).forEach((staff, row) => [1, 2, 3, 4].forEach(voice => {
    const own = find(id, staff.id, voice);
    if (own) for (const {event, onset, duration} of timeline(own.events, [1, 1])) for (const item of event.notes ?? []) {
      const start = starts.get(id) + onset[0] / onset[1], length = duration[0] / duration[1], before = notes.get(previous.get(item.id));
      if (before) { before.length += length; notes.set(item.id, before); } else notes.set(item.id, {row, start, length, pitch: pitchOf(item)});
    }
  }));
  return [...new Set(notes.values())];
}
const shown = list => list.map(({row, start, length, pitch}) => `${row} ${start.toFixed(4)} ${length.toFixed(4)} ${pitch}`).sort();

// A score as another program would write it in MIDI, one track for each staff.
function toMidi(document, options = {}) {
  const first = document.measures[0], tracks = staffList(document).map(() => []);
  tracks[0].push([0, meta(0x58, first.time[0], Math.log2(first.time[1]), 24, 8)], [0, meta(0x59, (first.key ?? 0) & 255, 0)]);
  for (const {row, start, length, pitch} of sounds(document)) tracks[row].push(...note(Math.round(start * 4 * DIVISION), length * 4 * DIVISION, pitch, {channel: row, ...options, shift: options.shift?.() ?? 0}));
  return midiFile(tracks);
}
const open = (bytes, options = {}) => { const midi = openMidi(bytes); return {midi, ...writeMidi(midi, {grid: midi.grid, ...options})}; };
const line = document => document.voices.filter(voice => voice.voice === 1).map(({events}) => events.map(({notes, dur, ratio}) =>
  `${notes ? notes.map(({step, alter, octave}) => step.toLowerCase() + ["b", "", "#"][alter + 1] + octave).join("+") : "r"}/${dur.join(":")}${ratio ? "t" : ""}`).join(" "));
const sound = document => { assert.deepEqual(validateDocument(document), []); assert.ok(layoutDocument(document).pages.every(page => page.slots.every(slot => !["overfull", "incomplete"].includes(slot.status)))); };

test("pitches take the names of the key", () => {
  const names = (key, minor) => Array.from({length: 12}, (_, i) => { const {step, alter} = spell(60 + i, key, minor); return step + ["b", "", "#"][alter + 1]; }).join(" ");
  assert.equal(names(0), "C C# D Eb E F F# G G# A Bb B");
  assert.equal(names(-3, true), "C Db D Eb E F F# G Ab A Bb B");
  assert.equal(names(4), "B# C# D D# E E# F# G G# A A# B");
  for (let key = -7; key <= 7; key++) for (const minor of [false, true]) for (let pitch = 12; pitch < 128; pitch++) assert.equal(pitchOf(spell(pitch, key, minor)), pitch);
});

test("samples come back from MIDI with their notes, durations and staves", () => {
  for (const name of ["ode-to-joy", "small-study", "small-waltz", "twinkle"]) {
    const document = parseDocument(read(`../web/samples/${name}.mezzo`));
    for (const options of [{}, {gate: 0.95}]) {
      const {document: again, far} = open(toMidi(document, options), {tracks: staffList(document).map(({part}, i) => ({staves: part.staves[1]?.id === staffList(document)[i].id ? "lower" : "one"}))});
      sound(again);
      assert.equal(far, 0, name);
      assert.deepEqual([again.measures.length, again.measures[0].time, again.measures[0].key], [document.measures.length, document.measures[0].time, document.measures[0].key ?? 0], name);
      const [before, after] = [document, again].map(sounds);
      assert.deepEqual(after.map(item => `${item.row} ${item.start.toFixed(4)} ${item.pitch}`).sort(), [...new Set(before.map(item => `${item.row} ${item.start.toFixed(4)} ${item.pitch}`))].sort(), name);
      const same = shown(after).filter(item => shown(before).includes(item)).length / before.length;
      assert.ok(same > 0.97, `${name}: ${same}`);
    }
  }
});

test("a melody is written as a reader expects", () => {
  const same = (source, expected = source, options = {}) => {
    const {document} = open(toMidi(score(source), options));
    sound(document);
    assert.deepEqual(line(document), expected.split("|").map(measure => measure.split(" ").map(item => item.replace(/\/(\d+)(\.?)/, (_, value, dot) => dot ? `/3:${value * 2}` : `/1:${value}`)).join(" ")));
  };
  same("c5/4 d5/8 e5/8 f5/2|g5/4. a5/8 g5/2");
  same("c5/8 d5/4 e5/8 f5/2|r/4 c5/4 r/2");
  same("c5/4 d5/8 e5/8 f5/2|g5/16 a5/16 g5/8 r/4 c5/2", undefined, {gate: 0.8});
  // Small inaccuracies do not matter, and a syncopation shows the middle.
  const random = randomSource(4);
  same("c5/4 d5/8 e5/8 f5/2|g5/16 a5/16 g5/8 e5/4 c5/2", undefined, {shift: () => random(30)});
  const {document} = open(midiFile([[...note(0, 720, 60), ...note(720, 960, 62), ...note(1680, 240, 64)]]));
  assert.deepEqual(line(document), ["c4/3:8 d4/1:8 d4/3:8 e4/1:8"]);
});

test("triplets, irregular measures, tempo and drums", () => {
  const events = [[0, meta(0x58, 3, 2, 24, 8)], [0, meta(0x51, 0x07, 0xA1, 0x20)], [1440, meta(0x58, 2, 2, 24, 8)], [1440, meta(0x51, 0x09, 0x27, 0xC0)], [0, [0xC0, 40]]];
  for (let i = 0; i < 3; i++) events.push(...note(i * 160, 150, 60 + i));
  events.push(...note(480, 960, 67), ...note(1440, 960, 65));
  const {document, midi, missing} = open(midiFile([events, [...note(0, 10, 36, {channel: 9}), ...note(480, 10, 38, {channel: 9})]]));
  sound(document);
  assert.deepEqual(line(document).slice(0, 2), ["c4/1:8t c#4/1:8t d4/1:8t g4/1:2", "f4/1:2"]);
  assert.deepEqual(document.measures.map(measure => measure.time), [[3, 4], [2, 4]]);
  assert.deepEqual(document.marks.map(mark => mark.bpm), [120, 100]);
  assert.deepEqual(midi.tracks.map(track => [track.name, track.drums]), [["Violin", false], ["Drums", true]]);
  assert.equal(document.parts[1].staves[0].clef, "percussion");
  assert.ok(missing.includes("loudness of the notes"));
  // Without triplets they go to the nearest 16th, and the caller hears of it.
  assert.ok(open(midiFile([events]), {triplets: false}).far > 0);
  // Chosen tracks only.
  assert.equal(open(midiFile([events, note(0, 480, 40)]), {tracks: [{use: false}, {}]}).document.parts.length, 1);
  assert.throws(() => open(midiFile([events]), {tracks: [{use: false}]}), /at least one/);
});

test("hands and voices", () => {
  const hands = Array.from({length: 8}, (_, i) => [...note(i * 240, 240, 72 + i % 5), ...(i % 4 ? [] : [...note(i * 240, 960, 48), ...note(i * 240, 960, 55)])]).flat();
  const {document, midi} = open(midiFile([hands]));
  sound(document);
  assert.equal(midi.tracks[0].staves, "two");
  assert.deepEqual(document.parts[0].staves.map(staff => staff.clef), ["G2", "F4"]);
  assert.deepEqual(document.voices.map(voice => [voice.staff, voice.voice, voice.events.length]), [["s1", 1, 8], ["s2", 1, 2]]);
  // On one staff, a held note under a melody takes the second voice.
  const single = open(midiFile([hands]), {tracks: [{staves: "one"}]}).document;
  sound(single);
  assert.deepEqual(single.voices.map(voice => [voice.voice, voice.events.length]), [[1, 8], [2, 2]]);
});

test("any notes give a sound score", () => {
  const random = randomSource(9);
  for (let round = 0; round < 60; round++) {
    const time = [[4, 2], [3, 2], [6, 3], [5, 2], [2, 1], [7, 3], [12, 3]][random(7)];
    const events = [[0, meta(0x58, ...time, 24, 8)], ...(round % 3 ? [] : [[random(9000), meta(0x58, 3, 2, 24, 8)], [random(9000), meta(0x59, random(8), 0)]])];
    for (let i = 0; i < 60; i++) events.push(...note(random(12000), 1 + random(1500), 30 + random(60)));
    const bytes = midiFile([events]), midi = openMidi(bytes);
    for (const staves of ["one", "two"]) for (const grid of [24, 12, 6]) {
      const {document, count} = writeMidi(midi, {grid, triplets: Boolean(random(2)), tracks: [{staves}]});
      sound(document);
      assert.equal(count, 60);
      assert.equal(new Set(document.voices.flatMap(voice => voice.events.flatMap(event => event.notes ?? []).map(item => pitchOf(item)))).size > 5, true);
    }
  }
});

test("damaged files are refused", () => {
  const good = midiFile([note(0, 480, 60)]);
  assert.equal(readMidiFile(good).tracks[0].notes.length, 1);
  assert.throws(() => readMidiFile(new Uint8Array(3)), /not a MIDI file/);
  assert.throws(() => readMidiFile(Uint8Array.from(Buffer.from("RIFF0000000000000"))), /not a MIDI file/);
  assert.throws(() => readMidiFile(midiFile([[]])), /no notes/);
  const random = randomSource(2);
  for (let i = 0; i < 400; i++) {
    const damaged = good.slice(0, 14 + random(good.length - 14));
    if (random(2)) damaged[14 + random(Math.max(1, damaged.length - 14))] = random(256);
    try { sound(open(damaged).document); } catch (error) { assert.match(error.message, /MIDI|time|notes|one track/, error.stack); }
  }
});

test("notes of a chord stand on lines of their own", () => {
  const names = (pitches, key) => spellChord(pitches, key).map(({step, alter, octave}) => step + ["b", "", "#"][alter + 1] + octave).join(" ");
  assert.equal(names([61, 60]), "C4 Db4");
  assert.equal(names([60, 64, 67, 70]), "C4 E4 G4 Bb4");
  assert.equal(names([63, 64], -3), "Eb4 Fb4");
  assert.equal(names([65, 66, 67], 2), "E#4 F#4 G4");
  for (let low = 40; low < 60; low++) for (const other of [1, 2, 3, 4]) assert.deepEqual(spellChord([low + other, low]).map(pitchOf), [low, low + other]);
});

// The part of the window that note entry talks to.
function writer(document) {
  const history = new History(document);
  const app = {get document() { return history.document; }, selection: [], view: {scene: {pages: []}, reveal() {}}, refresh() {}, focusOn() {}, fail(text) { throw new Error(text); },
    attempt: command => command(), commit(...change) { history.commit(...change); return true; }};
  const input = new NoteInput(app);
  history.subscribe(() => input.settle());
  input.start();
  return {history, input, app};
}

test("a chord played one key at a time is the chord written at once", () => {
  const random = randomSource(21);
  for (let round = 0; round < 200; round++) {
    const {history, input} = writer(createDocument());
    for (let step = 0; step < 14; step++) {
      const tuplet = random(4) ? null : [3, 2], keys = [...new Set(Array.from({length: 1 + random(5)}, () => 50 + random(24)))];
      input.setBase([1, [1, 2, 4, 8][random(4)]]);
      if (!random(3)) input.toggleDot();
      if (Boolean(tuplet) !== Boolean(input.tuplet)) input.setTuplet(tuplet);
      const before = history.document;
      let whole;
      try { whole = enterEvent(before, input.place, input.duration, spellChord(keys, 0), {tuplet: input.tuplet, base: input.unit ?? input.base}); }
      catch (error) { assert.match(error.message, /cannot be split|does not fit|tuplet/); continue; }
      keys.forEach((_, i) => input.enterKeys(keys.slice(0, i + 1), i > 0));
      assert.deepEqual(input.place, whole.next);
      assert.deepEqual(history.document, applyOperations(before, whole.operations));
      // One step to undo.
      const after = history.document, {place} = input;
      history.undo();
      assert.equal(history.document, before);
      history.redo();
      assert.equal(history.document, after);
      input.place = place;
    }
    assert.deepEqual(validateDocument(history.document), []);
  }
});

test("a chord ends when the insertion point moves", () => {
  const {history, input} = writer(createDocument());
  input.enterKeys([60], false);
  input.enterKeys([60, 64], true);
  input.enterRest();
  input.enterKeys([60, 64, 67], true);
  assert.deepEqual(line(history.document), ["c4+e4/1:4 r/1:4 g4/1:4 r/1:4", "r/1:1", "r/1:1", "r/1:1"].slice(0, line(history.document).length));
});
