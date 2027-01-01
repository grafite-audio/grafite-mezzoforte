import assert from "node:assert/strict";
import test from "node:test";
import {createDocument, validateDocument} from "../web/model/document.js";
import {compare} from "../web/model/fraction.js";
import {contentEnd, measureContexts, timeline} from "../web/model/music.js";
import {History} from "../web/model/history.js";
import * as measures from "../web/editor/measures.js";
import * as notes from "../web/editor/notes.js";
import {deepFreeze, randomSource, score, twoVoices} from "./helpers.js";

const START = {measure: null, staff: "s1", voice: 1, onset: [0, 1]};
// The music as text, in the notation of the score() helper.
const show = (document, voice = 1) => measureContexts(document).map(context => {
  const events = notes.eventsAt(document, context, {staff: "s1", voice});
  return events.map(({event}) => {
    const value = event.dur ? `/${event.dur.join(":")}` : "";
    const tied = document.spans.some(span => span.type === "tie" && event.notes?.some(note => note.id === span.from)) ? "~" : "";
    return (event.notes ?? []).map(note => note.step + ({1: "#", "-1": "b"}[note.alter] ?? "") + note.octave).join("+") + (event.rest ? "r" : "") + value + (event.tuplet ? `[${event.count}]` : "") + tied;
  }).join(" ") || "-";
}).join(" | ");

// Types letters as a user would.
function type(document, letters, dur = [1, 4], place = START) {
  const history = new History(document);
  for (const letter of letters) {
    const pitch = letter === "r" ? null : [notes.nearestPitch(history.document, place, letter.toUpperCase())];
    const entered = notes.enterEvent(history.document, place, dur, pitch);
    history.commit("Enter", entered.operations);
    place = entered.next;
  }
  return {history, place};
}

test("typing letters writes a melody and adds measures", () => {
  const {history, place} = type(createDocument(), "cdefgabc");
  assert.equal(show(history.document), "C5/1:4 D5/1:4 E5/1:4 F5/1:4 | G5/1:4 A5/1:4 B5/1:4 C6/1:4");
  assert.deepEqual(place, START);
  while (history.undo());
  assert.equal(history.document.measures.length, 0);
});

test("a note takes its other name and keeps its sound", () => {
  const document = score("c#5/4 d5/4 b4/4 e5+g#5/4"), history = new History(document);
  history.commit("Name", notes.respell(document, ["e1", "e2", "e3", "e4"]));
  assert.equal(show(history.document), "Db5/1:4 D5/1:4 Cb5/1:4 Fb5+Ab5/1:4");
  history.commit("Name", notes.respell(history.document, ["e1", "e3", "e4"]));
  assert.equal(show(history.document), show(document));
});

test("the octave follows the previous note", () => {
  assert.equal(show(type(createDocument(), "bcag").history.document), "B4/1:4 C5/1:4 A4/1:4 G4/1:4");
  assert.deepEqual(notes.nearestPitch(createDocument(), START, "B"), {step: "B", octave: 4});
  const bass = score("", {clef: "F4"});
  assert.deepEqual(notes.nearestPitch(bass, {measure: "m1", staff: "s1", onset: [0, 1]}, "D"), {step: "D", octave: 3});
});

test("new notes follow the key and earlier accidentals", () => {
  const document = score("c#5/4 r/2.", {key: -1});
  const next = notes.enterEvent(document, {measure: "m1", staff: "s1", onset: [1, 4]}, [1, 4], [{step: "C", octave: 5}]);
  assert.equal(new Set(next.operations.map(o => o.op)).size, 1);
  const history = new History(document);
  history.commit("C", next.operations);
  history.commit("B", notes.enterEvent(history.document, next.next, [1, 4], [{step: "B", octave: 4}]).operations);
  assert.equal(show(history.document), "C#5/1:4 C#5/1:4 Bb4/1:4 r/1:4");
});

test("writing replaces what is there and fills with rests", () => {
  const at = (onset, source = "c5/4 d5/4 e5/2") => (dur, pitch = [{step: "G", octave: 4}]) => {
    const history = new History(deepFreeze(score(source)));
    history.commit("Write", notes.enterEvent(history.document, {measure: "m1", staff: "s1", onset}, dur, pitch).operations);
    return show(history.document);
  };
  assert.equal(at([0, 1])([1, 8]), "G4/1:8 r/1:8 D5/1:4 E5/1:2");
  assert.equal(at([0, 1])([3, 8]), "G4/3:8 r/1:8 E5/1:2");
  assert.equal(at([1, 4])([1, 2]), "C5/1:4 G4/1:2 r/1:4");
  assert.equal(at([0, 1], "")([1, 8]), "G4/1:8 r/1:8 r/1:4 r/1:2");
  assert.equal(at([1, 2])([1, 2], null), "C5/1:4 D5/1:4 r/1:2");
});

test("a rest in a silent measure moves on without writing", () => {
  const {history, place} = type(score(" | "), "r", [1, 1], {measure: "m1", staff: "s1", onset: [0, 1]});
  assert.equal(history.document.voices.length, 0);
  assert.equal(place.measure, "m2");
});

test("changing durations, pitches and accidentals", () => {
  const document = deepFreeze(score("c5/4 d5/4 e5/4 f5/4", {key: 2}));
  const after = operations => { const history = new History(document); history.commit("x", operations); return show(history.document); };
  assert.equal(after(notes.setDuration(document, ["e1"], [1, 2])), "C5/1:2 E5/1:4 F5/1:4");
  assert.equal(after(notes.setDuration(document, ["e1", "e2"], [1, 8])), "C5/1:8 r/1:8 D5/1:8 r/1:8 E5/1:4 F5/1:4");
  assert.equal(after(notes.setDuration(document, ["e1", "e2"], [1, 2])), "C5/1:2 E5/1:4 F5/1:4");
  assert.equal(after(notes.movePitch(document, ["e1", "e4"], -1)), "B4/1:4 D5/1:4 E5/1:4 E5/1:4");
  assert.equal(after(notes.movePitch(document, ["e2"], -1)), "C5/1:4 C#5/1:4 E5/1:4 F5/1:4");
  assert.equal(after(notes.movePitch(document, ["e4"], 7)), "C5/1:4 D5/1:4 E5/1:4 F6/1:4");
  assert.equal(after(notes.changeAlter(document, ["e1"], 1)), "C#5/1:4 D5/1:4 E5/1:4 F5/1:4");
  assert.throws(() => notes.movePitch(document, ["e1"], 70), /range/);
  assert.throws(() => notes.setDuration(document, ["e4"], [1, 2]), /half does not fit/);
});

test("deleting leaves rests and drops what depends on the notes", () => {
  const document = score("c5/4 d5/4 e5/2 | c5/1");
  document.spans = [{id: "x1", type: "slur", from: "e1", to: "e3"}];
  const history = new History(document);
  history.commit("Delete", notes.deleteEvents(document, ["e3"]));
  assert.equal(show(history.document), "C5/1:4 D5/1:4 r/1:2 | C5/1:1");
  assert.equal(history.document.spans.length, 0);
  history.commit("Delete", notes.deleteEvents(history.document, ["e4"]));
  assert.equal(show(history.document), "C5/1:4 D5/1:4 r/1:2 | -");
  // In an overfull measure the last note really goes away.
  const overfull = new History(score("c5/1 d5/4"));
  overfull.commit("Delete", notes.deleteEvents(overfull.document, ["e2"]));
  assert.equal(show(overfull.document), "C5/1:1");
});

test("time signatures refill short measures and leave long ones to the user", () => {
  const history = new History(score("c5/1 | d5/4 e5/4 f5/2 | time=2/4 g5/2"));
  history.commit("3/4", measures.setTime(history.document, "m1", [3, 4]));
  assert.equal(show(history.document), "C5/1:1 | D5/1:4 E5/1:4 F5/1:2 | G5/1:2");
  history.commit("5/4", measures.setTime(history.document, "m1", [5, 4]));
  assert.equal(show(history.document), "C5/1:1 r/1:4 | D5/1:4 E5/1:4 F5/1:2 r/1:4 | G5/1:2");
  history.commit("4/4", measures.setTime(history.document, "m1", [4, 4]));
  assert.equal(show(history.document), "C5/1:1 | D5/1:4 E5/1:4 F5/1:2 | G5/1:2");
});

test("measures can be inserted and deleted without moving signatures", () => {
  const history = new History(score("c5/1 | d5/1 | time=3/4 key=1 e5/2. | f5/2.", {key: 2}));
  const signs = () => measureContexts(history.document).map(({time, key}) => `${time.join("/")} ${key}`).join(", ");
  history.commit("Insert", measures.insertMeasure(history.document, "m1"));
  assert.equal(signs(), "4/4 2, 4/4 2, 4/4 2, 3/4 1, 3/4 1");
  assert.equal(history.document.measures[1].time, undefined);
  history.commit("Delete", measures.deleteMeasure(history.document, history.document.measures[0].id));
  history.commit("Delete", measures.deleteMeasure(history.document, "m3"));
  assert.equal(signs(), "4/4 2, 4/4 2, 3/4 1");
  assert.equal(show(history.document), "C5/1:1 | D5/1:1 | F5/3:4");
  for (const id of ["m1", "m2", "m4"]) history.commit("Delete", measures.deleteMeasure(history.document, id));
  assert.equal(history.document.measures.length, 0);
});

test("a pickup measure", () => {
  const history = new History(score(" | "));
  history.commit("Pickup", measures.setLength(history.document, "m1", [1, 4]));
  const {history: typed, place} = type(history.document, "g", [1, 4], {measure: "m1", staff: "s1", onset: [0, 1]});
  assert.equal(show(typed.document), "G4/1:4 | -");
  assert.equal(place.measure, "m2");
});

test("the insertion point moves by events", () => {
  const document = score("c5/4 d5/2. | | e5/1");
  const steps = [];
  for (let place = {measure: "m1", staff: "s1", onset: [0, 1]}; steps.length < 6; place = notes.stepPlace(document, place, 1))
    steps.push(`${place.measure} ${place.onset.join("/")}`);
  assert.deepEqual(steps, ["m1 0/1", "m1 1/4", "m2 0/1", "m3 0/1", "null 0/1", "null 0/1"]);
  assert.equal(notes.eventBefore(document, START).id, "e3");
  assert.equal(notes.eventBefore(document, {measure: "m1", staff: "s1", onset: [0, 1]}), null);
});

test("notes continue over the barline with ties", () => {
  const write = (source, onset, dur, pitches = [{step: "G", octave: 4}]) => {
    const history = new History(deepFreeze(score(source)));
    const {operations, next} = notes.enterEvent(history.document, {measure: "m1", staff: "s1", onset}, dur, pitches);
    history.commit("Write", operations);
    return `${show(history.document)} > ${next.measure} ${next.onset.join("/")}`;
  };
  assert.equal(write("c5/2. r/4 | d5/1", [3, 4], [1, 2]), "C5/3:4 G4/1:4~ | G4/1:4 r/1:4 r/1:2 > m2 1/4");
  assert.equal(write("c5/2. r/4", [3, 4], [1, 1]), "C5/3:4 G4/1:4~ | G4/3:4 r/1:4 > m2 3/4");
  assert.equal(write("c5/4. r/8 r/2", [3, 8], [1, 1]), "C5/3:8 G4/1:2~ G4/1:8~ | G4/3:8 r/1:8 r/1:2 > m2 3/8");
  assert.equal(write("c5/2. r/4 | d5/1", [3, 4], [1, 2], null), "C5/3:4 r/1:4 | - > m2 1/4");
  // An alteration implied in the first measure is kept in the second.
  assert.equal(write("g#4/2. r/4", [3, 4], [1, 2]), "G#4/3:4 G#4/1:4~ | G#4/1:4 r/1:4 r/1:2 > m2 1/4");
});

test("tied notes change together", () => {
  const history = new History(score("c5/2 g4/2~ | g4/4~ g4/4 a4/2"));
  history.commit("Up", notes.movePitch(history.document, ["e3"], 1));
  assert.equal(show(history.document), "C5/1:2 A4/1:2~ | A4/1:4~ A4/1:4 A4/1:2");
  history.commit("Sharp", notes.changeAlter(history.document, ["e2"], 1));
  assert.equal(show(history.document), "C5/1:2 A#4/1:2~ | A#4/1:4~ A#4/1:4 A4/1:2");
  history.commit("Delete", notes.deleteEvents(history.document, ["e3"]));
  assert.equal(show(history.document), "C5/1:2 A#4/1:2 | r/1:4 A#4/1:4 A4/1:2");
});

test("ties are added and removed", () => {
  const history = new History(score("c5/4 c5/4 d5/2 | d5/1"));
  history.commit("Tie", notes.toggleTies(history.document, ["e1", "e3"]));
  assert.equal(show(history.document), "C5/1:4~ C5/1:4 D5/1:2~ | D5/1:1");
  history.commit("Untie", notes.toggleTies(history.document, ["e1"]));
  assert.equal(show(history.document), "C5/1:4 C5/1:4 D5/1:2~ | D5/1:1");
  assert.throws(() => notes.toggleTies(history.document, ["e2"]), /same note/);
  assert.throws(() => notes.toggleTies(history.document, ["e4"]), /same note/);
});

test("chords grow, shrink and move note by note", () => {
  const history = new History(score("c4/4 r/2.", {key: 1}));
  const add = step => history.commit("Add", notes.addToChord(history.document, "e1", notes.pitchAbove(history.document, "e1", step)));
  add("E"); add("G"); add("C"); add("F");
  assert.equal(show(history.document), "C4+E4+G4+C5+F#5/1:4 r/3:4");
  assert.throws(() => notes.addToChord(history.document, "e1", {step: "E", octave: 4}), /already/);
  const [, e, g] = history.document.voices[0].events[0].notes;
  history.commit("Move", notes.movePitch(history.document, [e.id], -1));
  assert.equal(show(history.document), "C4+D4+G4+C5+F#5/1:4 r/3:4");
  assert.throws(() => notes.movePitch(history.document, [e.id], -1), /already/);
  history.commit("Delete", notes.deleteEvents(history.document, [e.id, g.id]));
  assert.equal(show(history.document), "C4+C5+F#5/1:4 r/3:4");
  history.commit("Longer", notes.setDuration(history.document, [history.document.voices[0].events[0].notes[0].id], [1, 2]));
  assert.equal(show(history.document), "C4+C5+F#5/1:2 r/1:2");
});

test("tuplets are written, changed and dissolved", () => {
  const triplet = {tuplet: [3, 2], base: [1, 8]};
  let history = new History(createDocument()), place = START;
  const write = (dur, pitch, options = triplet) => {
    const entered = notes.enterEvent(history.document, place, dur, pitch && [pitch], options);
    history.commit("Write", entered.operations);
    place = entered.next;
  };
  write([1, 8], {step: "C", octave: 5});
  assert.equal(show(history.document), "C5/1:8[3] r/1:8[3] r/1:8[3] r/1:4 r/1:2");
  assert.deepEqual(place.onset, [1, 12]);
  write([1, 8], {step: "D", octave: 5}); write([1, 8], {step: "E", octave: 5});
  assert.deepEqual(place.onset, [1, 4]);
  // A quarter and an eighth share the next one.
  write([1, 4], {step: "F", octave: 5}); write([1, 8], null);
  assert.equal(show(history.document), "C5/1:8[3] D5/1:8[3] E5/1:8[3] F5/1:4[3] r/1:8[3] r/1:2");
  assert.equal(new Set(history.document.voices[0].events.map(event => event.tuplet)).size, 3);
  assert.throws(() => notes.setDuration(history.document, [history.document.voices[0].events[0].id], [1, 1]), /rest of the tuplet/);
  const [first, second, third] = history.document.voices[0].events;
  history.commit("Longer", notes.setDuration(history.document, [first.id], [1, 4]));
  assert.match(show(history.document), /^C5\/1:4\[3\] E5\/1:8\[3\] F5/);
  history.commit("Delete", notes.deleteEvents(history.document, [first.id, third.id]));
  assert.match(show(history.document), /^r\/1:4 F5\/1:4\[3\]/);
  assert.ok(second);
  // A note written inside a tuplet joins it.
  history = new History(score("{3:2 c5/8 d5/8 e5/8 } f5/2."));
  history.commit("Over", notes.enterEvent(history.document, {measure: "m1", staff: "s1", onset: [0, 1]}, [1, 8], [{step: "G", octave: 4}]).operations);
  assert.equal(show(history.document), "G4/1:8[3] D5/1:8[3] E5/1:8[3] F5/3:4");
  // A long note from before the tuplet replaces all of it.
  history = new History(score("c5/8 {3:2 c5/8 d5/8 e5/8 } f5/8 g5/2"));
  history.commit("Over", notes.setDuration(history.document, ["e1"], [1, 4]));
  assert.equal(show(history.document), "C5/1:4 r/1:8 F5/1:8 G5/1:2");
});

test("a second voice lives beside the first", () => {
  const history = new History(score("c5/4 d5/4 e5/4 f5/4 | g5/1"));
  let place = {measure: "m1", staff: "s1", voice: 2, onset: [0, 1]};
  // Where the second voice rests, the moments of the first one are open.
  const stops = [];
  for (let i = 0, at = place; i < 6; i++, at = notes.stepPlace(history.document, at, 1)) stops.push(`${at.measure} ${at.onset.join("/")}`);
  assert.deepEqual(stops, ["m1 0/1", "m1 1/4", "m1 1/2", "m1 3/4", "m2 0/1", "null 0/1"]);
  place = notes.stepPlace(history.document, place, 2);
  const step = notes.nearestPitch(history.document, place, "C");
  assert.deepEqual(step, {step: "C", octave: 4});
  history.commit("Low", notes.enterEvent(history.document, place, [1, 4], [step]).operations);
  assert.equal(show(history.document), "C5/1:4 D5/1:4 E5/1:4 F5/1:4 | G5/1:1");
  assert.equal(show(history.document, 2), "r/1:2 C4/1:4 r/1:4 | -");
  // Deleting a rest hides it; the voice goes with its last note.
  const [rest, note] = history.document.voices.find(voice => voice.voice === 2).events;
  history.commit("Hide", notes.deleteEvents(history.document, [rest.id]));
  assert.equal(history.document.voices.find(voice => voice.voice === 2).events[0].hidden, true);
  history.commit("Delete", notes.deleteEvents(history.document, [note.id]));
  assert.equal(history.document.voices.some(voice => voice.voice === 2), false);
  // With one voice only, a deleted rest stays in view.
  const single = new History(score("c5/2 r/2"));
  assert.equal(notes.deleteEvents(single.document, ["e2"]).at(-1).value.at(-1).hidden, undefined);
});

test("ties and measures work in the second voice", () => {
  const history = new History(twoVoices("c5/1 | d5/1", "r/2. e4/4 | R"));
  const place = {measure: "m1", staff: "s1", voice: 2, onset: [3, 4]};
  history.commit("Long", notes.enterEvent(history.document, place, [1, 2], [{step: "F", octave: 4}]).operations);
  assert.equal(show(history.document, 2), "r/3:4 F4/1:4~ | F4/1:4 r/1:4 r/1:2");
  assert.equal(show(history.document), "C5/1:1 | D5/1:1");
  history.commit("Shorter", measures.setTime(history.document, "m1", [5, 4]));
  assert.equal(show(history.document, 2), "r/3:4 F4/1:4~ r/1:4 | F4/1:4 r/1:4 r/1:2 r/1:4");
  history.commit("Clear", measures.clearMeasures(history.document, ["m1"], ["s1"]));
  assert.equal(history.document.voices.filter(voice => voice.measure === "m1").length, 0);
  assert.equal(history.document.spans.length, 0);
});

test("random writing keeps every written measure full and the document valid", () => {
  const random = randomSource(11);
  const history = new History(createDocument());
  let place = START, refused = 0;
  for (let i = 0; i < 1500; i++) {
    const {document} = history;
    const events = document.voices.flatMap(voice => voice.events.map(event => event.id));
    const id = events[random(events.length || 1)];
    try {
      const dur = [[1, 1], [1, 2], [1, 4], [1, 8], [1, 16], [3, 8], [3, 4], [7, 16]][random(8)];
      const action = random(12);
      if (random(12) === 0) place = notes.stepPlace(document, {...place, voice: 3 - place.voice}, 0);
      if (action < 5 || !id) {
        const pitches = random(5) ? [{step: "CDEFGAB"[random(7)], octave: 3 + random(3)}] : null;
        const tuplet = random(4) ? null : [[3, 2], [5, 4], [6, 4], [2, 3]][random(4)];
        const entered = notes.enterEvent(document, place, dur, pitches, {tuplet, base: dur});
        history.commit("Enter", entered.operations);
        place = entered.next;
      } else if (action === 5) history.commit("Duration", notes.setDuration(document, [id], dur));
      else if (action === 6) history.commit("Delete", notes.deleteEvents(document, [id]));
      else if (action === 7) history.commit("Pitch", notes.movePitch(document, [id], random(5) - 2));
      else if (action === 8) place = notes.stepPlace(document, place, random(9) - 4);
      else if (action === 9) history.commit("Tie", notes.toggleTies(document, [id]));
      else if (action === 10) history.commit("Chord", notes.addToChord(document, id, {step: "CDEFGAB"[random(7)], octave: 3 + random(3)}));
      else if (random(4) === 0) { history.undo(); place = notes.stepPlace(history.document, place, 0); }
    } catch (error) {
      if (!/does not fit|no simple length|same note right after|already has|write a note first|cannot be split/.test(error.message)) throw error;
      refused++;
    }
    assert.deepEqual(validateDocument(history.document), []);
    for (const context of measureContexts(history.document))
      for (const track of notes.tracksOf(history.document)) {
        const items = notes.eventsAt(history.document, context, track);
        if (items.length) assert.equal(compare(contentEnd(items), context.length), 0, `step ${i}`);
      }
  }
  assert.ok(refused < 1000 && history.document.measures.length > 5);
  assert.ok(timeline([], [1, 1]).length === 0);
});
