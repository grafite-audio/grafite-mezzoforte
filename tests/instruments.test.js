import assert from "node:assert/strict";
import test from "node:test";
import {validateDocument} from "../web/model/document.js";
import {applyOperations} from "../web/model/operations.js";
import {addInstrument, FAMILIES, isBracketed, moveInstrument, removeInstrument, toggleBracket} from "../web/editor/instruments.js";
import {createScore} from "../web/editor/templates.js";
import {enterEvent} from "../web/editor/notes.js";
import {setTempo, tempoOf, toggleSlur} from "../web/editor/signs.js";
import {setClef} from "../web/editor/measures.js";
import {readMusicXml} from "../web/exchange/musicxml-read.js";
import {writeMusicXml} from "../web/exchange/musicxml-write.js";
import {layoutDocument} from "../web/layout/layout.js";
import {deepFreeze, randomSource} from "./helpers.js";

const change = (document, operations) => {
  const next = deepFreeze(applyOperations(document, operations));
  assert.deepEqual(validateDocument(next), []);
  return next;
};
const instrument = name => Object.values(FAMILIES).flat().find(([known]) => known === name);
const names = document => document.parts.map(part => part.name);
const brackets = document => (document.groups ?? []).map(({from, to}) => [from, to].map(id => document.parts.find(part => part.id === id).name).join(" to "));
const id = (document, name) => document.parts.find(part => part.name === name).id;
// A quartet with a slurred note on every staff, a clef change and a tempo.
function quartet() {
  let document = createScore({template: "quartet", measures: 2});
  for (const part of document.parts) for (const step of ["C", "D"])
    document = change(document, enterEvent(document, {measure: "m1", staff: part.staves[0].id, voice: 1, onset: step === "C" ? [0, 1] : [1, 2]}, [1, 2], [{step, alter: 0, octave: 4}]).operations);
  for (const voice of document.voices) document = change(document, toggleSlur(document, voice.events.map(event => event.id)));
  document = change(document, setClef(document, {measure: "m2", staff: "s4", onset: [0, 1]}, "C4"));
  return change(document, setTempo(document, "m1", {text: "Allegro"}));
}

test("instruments go to their usual place, with new names", () => {
  let document = quartet();
  for (const name of ["Flute", "Piano", "Flute", "Horn", "Voice"]) document = change(document, addInstrument(document, instrument(name)));
  assert.deepEqual(names(document), ["Flute", "Flute 2", "Horn", "Voice", "Violin I", "Violin II", "Viola", "Cello", "Piano"]);
  assert.deepEqual(brackets(document), ["Violin I to Cello"]);
  assert.equal(document.parts[1].shortName, "Fl. 2");
  // The tempo stays on top, and the panel still finds it.
  assert.equal(tempoOf(document, "m1").text, "Allegro");
  const [page] = layoutDocument(document).pages;
  assert.equal(new Set(page.slots.filter(slot => slot.measure === "m1").map(slot => slot.staff)).size, 10);
  assert.deepEqual(names(readMusicXml(writeMusicXml(document)).document), names(document));
});

test("an instrument goes away with everything it had", () => {
  const document = quartet();
  const without = change(document, removeInstrument(document, id(document, "Cello")));
  assert.deepEqual([names(without), without.voices.length, without.spans.length, without.clefs, brackets(without)],
    [["Violin I", "Violin II", "Viola"], 3, 3, [], ["Violin I to Viola"]]);
  const first = change(document, removeInstrument(document, id(document, "Violin I")));
  assert.deepEqual([tempoOf(first, "m1").text, brackets(first)], ["Allegro", ["Violin II to Cello"]]);
  let one = first;
  for (const name of ["Violin II", "Viola"]) one = change(one, removeInstrument(one, id(one, name)));
  assert.equal(one.groups, undefined);
  assert.throws(() => removeInstrument(one, one.parts[0].id), /at least one/);
});

test("moving keeps music, tempo and brackets", () => {
  let document = quartet();
  const move = (name, step) => { document = change(document, moveInstrument(document, id(document, name), step)); };
  move("Violin I", 1);
  assert.deepEqual([names(document)[0], brackets(document), tempoOf(document, "m1").text], ["Violin II", ["Violin II to Cello"], "Allegro"]);
  document = change(document, addInstrument(document, instrument("Flute")));
  move("Flute", 1);
  assert.deepEqual([names(document).slice(0, 2), brackets(document)], [["Violin II", "Flute"], ["Violin II to Cello"]]);
  document = change(document, addInstrument(document, instrument("Piano")));
  move("Cello", 1);
  assert.deepEqual([names(document).slice(-2), brackets(document)], [["Piano", "Cello"], ["Violin II to Viola"]]);
  assert.deepEqual(moveInstrument(document, id(document, "Cello"), 1), []);
});

test("brackets are split and joined", () => {
  let document = quartet();
  const toggle = name => { document = change(document, toggleBracket(document, id(document, name))); };
  toggle("Violin II");
  assert.deepEqual(brackets(document), ["Violin I to Violin II", "Viola to Cello"]);
  assert.equal(isBracketed(document, id(document, "Violin II")), false);
  toggle("Violin I");
  assert.deepEqual(brackets(document), ["Viola to Cello"]);
  toggle("Violin II");
  toggle("Violin I");
  assert.deepEqual(brackets(document), ["Violin I to Cello"]);
  for (const name of ["Violin I", "Violin II", "Viola"]) toggle(name);
  assert.equal(document.groups, undefined);
});

test("random changes of instruments keep the score sound", () => {
  const random = randomSource(21), all = Object.values(FAMILIES).flat();
  for (let round = 0; round < 40; round++) {
    let document = quartet();
    for (let i = 0; i < 12; i++) {
      const part = document.parts[random(document.parts.length)].id, choice = random(5);
      if (choice === 0) document = change(document, addInstrument(document, all[random(all.length)]));
      else if (choice === 1 && document.parts.length > 1) document = change(document, removeInstrument(document, part));
      else if (choice === 2 && part !== document.parts.at(-1).id) document = change(document, toggleBracket(document, part));
      else document = change(document, moveInstrument(document, part, random(2) ? 1 : -1));
      assert.equal(tempoOf(document, "m1")?.text, "Allegro");
    }
    layoutDocument(document);
  }
});
