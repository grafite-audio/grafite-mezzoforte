// Note entry: the insertion point, the chosen duration and what keys and
// clicks do with them.
import {compare} from "../model/fraction.js";
import {clefFinder, measureContexts, noteAtPosition, spellChord, staffList} from "../model/music.js";
import {planEvent} from "../layout/music/cells.js";
import {lineY} from "../layout/music/shapes.js";
import {glyph, line, place as placeItem} from "../layout/scene.js";
import {musicIsOpen} from "./commands.js";
import {positionAt, slotAt} from "./geometry.js";
import {toggleSlur} from "./signs.js";
import {addMeasures} from "./measures.js";
import {addToChord, changeAlter, deleteEvents, enterEvent, eventBefore, eventIds, locate, movePitch, nearestPitch, respell,
  onsetsOf, pitchAbove, placesOf, setAlter, setDuration, stepPlace, toggleTies} from "./notes.js";

// Digits as in other notation programs: 5 is a quarter, each step doubles.
export const DURATIONS = [["1", [1, 64], "64th"], ["2", [1, 32], "32nd"], ["3", [1, 16], "16th"], ["4", [1, 8], "Eighth"],
  ["5", [1, 4], "Quarter"], ["6", [1, 2], "Half"], ["7", [1, 1], "Whole"]];
// [notes, in the time of], with the name shown to the user.
export const TUPLETS = [[[2, 3], "Duplet"], [[3, 2], "Triplet"], [[4, 3], "Quadruplet"], [[5, 4], "Quintuplet"],
  [[6, 4], "Sextuplet"], [[7, 4], "Septuplet"]];
const dotted = ([n, d]) => n === 1 ? [3, d * 2] : [1, d / 2];

export class NoteInput {
  active = false;
  place = null;        // {measure, staff, voice, onset}
  base = [1, 4];
  dots = 0;
  rest = false;        // clicks write rests
  tuplet = null;       // for example [3, 2]: new events form triplets
  // The value that tuplets count, fixed by the first note written in them:
  // triplets of eighths may then hold a quarter and an eighth.
  unit = null;
  slurFrom = null;     // the note where a slur being written starts
  #hover = null;
  #keys = null;        // the chord that a MIDI keyboard is writing
  #last = null;        // the note before the insertion point, see `targets`

  constructor(app) { this.app = app; }

  get duration() { return this.dots ? dotted(this.base) : this.base; }

  start() {
    const {app} = this;
    if (!musicIsOpen(app.document)) { app.fail("The music layer is hidden or locked."); return; }
    // Manuscript paper has no measures to write in.
    if (!app.document.measures.length && !app.commit("Add measures", addMeasures(app.document, 4))) return;
    const [selected] = app.selection;
    const found = selected && locate(app.document, selected);
    const staff = app.focus?.staff ?? staffList(app.document)[0].id;
    this.place = found ? {measure: found.context.id, ...found.track, onset: found.onset}
      : app.focus ? {measure: app.focus.measure, staff: app.focus.staff, voice: 1, onset: [0, 1]} : placesOf(app.document, {staff})[0];
    this.active = true;
    this.tuplet = this.unit = this.slurFrom = null;
    app.focusOn(null);
  }
  stop() {
    this.active = false;
    this.#hover = null;
    // The side panel stays on the measure that was being written.
    this.app.focusOn(this.place.measure && this.place);
  }

  // Keeps the insertion point on something that exists, for example after undo.
  settle() {
    if (!this.active) return;
    const {document} = this.app;
    const staves = staffList(document);
    if (!staves.some(staff => staff.id === this.place.staff)) this.place = {...this.place, staff: staves[0].id};
    if (this.place.measure && !document.measures.some(measure => measure.id === this.place.measure))
      this.place = {...this.place, measure: null, onset: [0, 1]};
    this.place = stepPlace(document, this.place, 0);
  }

  #enter(pitches, tieFrom = null) {
    const {app} = this;
    app.attempt(() => {
      const {operations, next} = enterEvent(app.document, this.place, this.duration, pitches,
        {tuplet: this.tuplet, base: this.unit ?? this.base, tieFrom});
      // Set first: committing redraws the insertion point.
      const previous = this.place;
      this.place = next;
      if (operations.length && !app.commit(pitches ? "Write note" : "Write rest", operations)) this.place = previous;
      else if (this.tuplet) this.unit ??= this.base;
      app.refresh();
      this.reveal();
    });
  }
  enterLetter(letter) { this.#enter([nearestPitch(this.app.document, this.place, letter.toUpperCase())]); }
  // Adds a note above the last chord, or above the selected one.
  addLetter(letter) {
    const {app} = this;
    const [id, ...others] = eventIds(app.document, this.targets);
    if (!id || others.length) return;
    app.attempt(() => locate(app.document, id).event.notes ? app.commit("Add note to chord",
      addToChord(app.document, id, pitchAbove(app.document, id, letter.toUpperCase()))) : this.enterLetter(letter));
  }
  // While writing: the last notes sound on for the chosen duration.
  // Otherwise: ties the selected notes to the next ones, or unties them.
  tie() {
    const {app} = this;
    if (!this.active) { app.attempt(() => app.commit("Tie", toggleTies(app.document, app.selection))); return; }
    const [id] = this.targets;
    const event = id && locate(app.document, id).event;
    if (event?.notes) this.#enter(event.notes, id);
    else app.fail("Write a note first, then tie it.");
  }
  // Starts a slur at the last note written; the second time, ends it there.
  slur() {
    const {app} = this;
    const [id] = this.targets;
    if (!id) { app.fail("Write a note first, then start the slur."); return; }
    const from = this.slurFrom && locate(app.document, this.slurFrom) ? this.slurFrom : null;
    if (from && from !== id) app.attempt(() => app.commit("Slur", toggleSlur(app.document, [from, id])));
    this.slurFrom = from ? null : id;
    app.refresh();
  }
  setTuplet(tuplet) { this.tuplet = tuplet; this.unit = null; this.app.refresh(); }
  enterRest() { this.#enter(null); }
  // From a MIDI keyboard. A chord that grows is written again from the document
  // before it, so that measures and ties are those of a chord written at once.
  enterKeys(pitches, again) {
    const {app} = this;
    const goesOn = again && this.#keys?.document === app.document && this.#keys.next === String(Object.values(this.place));
    if (!goesOn) this.#keys = {before: app.document, place: this.place, unit: this.unit, first: pitches.length - 1};
    const {before, place, unit, first} = this.#keys, contexts = measureContexts(before);
    const {key = 0} = contexts.find(({id}) => id === place.measure) ?? contexts.at(-1) ?? {};
    app.attempt(() => {
      const {operations, next} = enterEvent(before, place, this.duration, spellChord(pitches.slice(first), key), {tuplet: this.tuplet, base: unit ?? this.base});
      const previous = this.place;
      this.place = next;
      if (!app.commit("Write note", operations, goesOn ? {from: before} : {})) this.place = previous;
      else if (this.tuplet) this.unit ??= this.base;
      Object.assign(this.#keys, {document: app.document, next: String(Object.values(this.place))});
      app.refresh();
      this.reveal();
    });
  }

  move(amount) {
    this.place = stepPlace(this.app.document, this.place, amount);
    this.app.refresh();
    this.reveal();
  }
  moveStaff(amount) {
    const staves = staffList(this.app.document);
    const at = staves.findIndex(staff => staff.id === this.place.staff) + amount;
    if (staves[at]) { this.place = {...this.place, staff: staves[at].id}; this.move(0); }
  }

  setVoice(voice) {
    this.place = {...this.place, voice};
    this.move(0);
  }

  // The notes that pitch and duration commands act on: the selection or, in
  // note entry, the note before the insertion point.
  get targets() {
    const {app} = this;
    if (!this.active) return app.selection;
    // Every button of the side panel asks, at every key.
    if (this.#last?.document !== app.document || this.#last.place !== this.place) {
      const before = eventBefore(app.document, this.place);
      this.#last = {document: app.document, place: this.place, ids: before?.sounds ? [before.id] : []};
    }
    return this.#last.ids;
  }
  pitch(steps) { this.#change("Change pitch", ids => movePitch(this.app.document, ids, steps), "pitch"); }
  semitone(amount) { this.#change("Change accidental", ids => changeAlter(this.app.document, ids, amount), "pitch"); }
  alter(value) { this.#change("Change accidental", ids => setAlter(this.app.document, ids, value)); }
  respell() { this.#change("Change name", ids => respell(this.app.document, ids)); }
  #change(label, make, merge = null) {
    const ids = this.targets;
    if (ids.length) this.app.attempt(() => this.app.commit(label, make(ids), {mergeKey: merge && `${merge} ${ids.join()}`}));
  }

  setBase(base) { this.base = base; this.dots = 0; this.#applyDuration(); }
  toggleDot() { this.dots = this.dots ? 0 : 1; this.#applyDuration(); }
  // With notes selected, the duration keys change them. While writing they
  // only choose the next duration.
  #applyDuration() {
    const {app} = this;
    if (!this.active && app.selection.length)
      app.attempt(() => app.commit("Change duration", setDuration(app.document, app.selection, this.duration)));
    app.refresh();
  }
  // Shows the duration of a selected event in the buttons.
  follow(event) {
    if (!event?.dur) return;
    const [n, d] = event.dur;
    this.dots = n === 3 ? 1 : 0;
    this.base = this.dots ? [1, d / 2] : n === 1 ? [n, d] : this.base;
  }

  // Backspace undoes the last thing written: it becomes a rest and the
  // insertion point goes back to it.
  erase() {
    const {app} = this;
    const before = eventBefore(app.document, this.place);
    if (!before) return;
    this.place = before.place;
    if (!before.sounds || !app.commit("Delete note", deleteEvents(app.document, [before.id]))) app.refresh();
    this.reveal();
  }

  // Horizontal position of a moment of a measure.
  #xOf(slot, onset) {
    const {columns, box: [left, , width, height]} = slot;
    const exact = columns.find(column => compare(column.onset, onset) === 0);
    if (exact) return exact.x;
    if (!columns.length) return slot.content + height / 4;
    // Between two columns, in proportion to the time.
    const time = ([n, d]) => n / d;
    const before = columns.findLast(column => compare(column.onset, onset) < 0) ?? {onset: [0, 1], x: slot.content};
    const after = columns.find(column => compare(column.onset, onset) > 0) ??
      {onset: measureContexts(this.app.document).find(({id}) => id === slot.measure).length, x: left + width};
    return before.x + (after.x - before.x) * (time(onset) - time(before.onset)) / (time(after.onset) - time(before.onset));
  }
  #target(page, x, y) {
    const slot = slotAt(page, x, y);
    if (!slot) return null;
    // The moment at or just before the pointer.
    const {document} = this.app, {voice} = this.place;
    const context = measureContexts(document).find(({id}) => id === slot.measure);
    const places = onsetsOf(document, context, {staff: slot.staff, voice}).map(onset => ({onset, x: this.#xOf(slot, onset)}));
    const place = places.findLast(item => item.x - slot.box[3] / 4 * 0.7 <= x) ?? places[0];
    const event = slot.events.find(item => item.voice === voice && compare(item.onset, place.onset) === 0);
    return {slot, id: event?.id, position: positionAt(slot, y), ...place};
  }
  click(index, x, y, add = false) {
    const {app} = this;
    const target = this.#target(app.view.scene.pages[index], x, y);
    if (!target) return;
    const staff = staffList(app.document).find(({id}) => id === target.slot.staff);
    const pitch = noteAtPosition(target.position, clefFinder(app.document).at(target.slot.measure, staff.id, target.onset));
    // Shift adds a note to the chord under the pointer.
    if (add && target.id) {
      app.attempt(() => app.commit("Add note to chord", addToChord(app.document, target.id, pitch)));
      return;
    }
    this.place = {...this.place, measure: target.slot.measure, staff: staff.id, onset: target.onset};
    this.#enter(this.rest ? null : [pitch]);
  }
  hover(index, x, y) {
    const target = index < 0 ? null : this.#target(this.app.view.scene.pages[index], x, y);
    this.#hover = target && {index, ...target};
    this.app.drawSelection();
  }

  // Where the insertion point is drawn: {page, box}, or null.
  caret() {
    const {pages} = this.app.view.scene;
    const {measure, staff, onset} = this.place;
    const find = test => pages.flatMap((page, index) => page.slots.filter(test).map(slot => ({index, slot}))).at(-1);
    const found = find(slot => slot.staff === staff && (measure === null || slot.measure === measure));
    if (!found) return null;
    const {index, slot} = found;
    const [left, top, width, height] = slot.box, space = height / 4;
    const x = measure === null ? left + width + space * 2 : this.#xOf(slot, onset) - space * 0.4;
    return {page: index, box: [x, top - space * 1.5, space * 0.25, height + space * 3]};
  }
  marks() {
    if (!this.active) return [];
    const marks = [];
    const caret = this.caret();
    if (caret) marks.push({page: caret.page, caret: caret.box, voice: this.place.voice});
    if (this.#hover) {
      const {index, slot: {box: [, top, , height]}, x, position} = this.#hover;
      const event = {base: this.base, dots: this.dots, notes: this.rest ? [] : [{position}], flags: 0, stem: null, forced: null, beam: null};
      const plan = planEvent(event);
      const items = this.rest ? [glyph(plan.name, 0, lineY(plan.name === "restWhole" ? 6 : 4), 1)] : [glyph(plan.name, 0, lineY(position), 1)];
      if (!this.rest) {
        for (let at = -2; at >= position; at -= 2) items.push(line(-0.4, lineY(at), plan.width + 0.4, lineY(at), 0.16));
        for (let at = 10; at <= position; at += 2) items.push(line(-0.4, lineY(at), plan.width + 0.4, lineY(at), 0.16));
      }
      marks.push({page: index, ghost: items.map(item => placeItem(item, height / 4, x, top))});
    }
    return marks;
  }
  reveal() {
    const caret = this.caret();
    if (caret) this.app.view.reveal(caret.page, caret.box);
  }

  // Keys while writing. Returns whether the key was used.
  key(event, key) {
    const digit = DURATIONS.find(([name]) => name === key);
    if (/^[a-g]$/.test(key)) event.shiftKey ? this.addLetter(key) : this.enterLetter(key);
    else if (key === "t") this.tie();
    else if (key === "v") this.setVoice(3 - this.place.voice);
    else if (key === "u") this.setTuplet(this.tuplet ? null : [3, 2]);
    else if (digit) this.setBase(digit[1]);
    else if (key === "0" || key === "r") this.enterRest();
    else if (key === ".") this.toggleDot();
    else if (key === "ArrowLeft") this.move(-1);
    else if (key === "ArrowRight") this.move(1);
    else if (event.altKey && key === "ArrowUp") this.moveStaff(-1);
    else if (event.altKey && key === "ArrowDown") this.moveStaff(1);
    else if (key === "ArrowUp") this.pitch(event.shiftKey ? 7 : 1);
    else if (key === "ArrowDown") this.pitch(event.shiftKey ? -7 : -1);
    else if (key === "+" || key === "=") this.semitone(1);
    else if (key === "-") this.semitone(-1);
    else if (key === "q") this.respell();
    else if (key === "Backspace" || key === "Delete") this.erase();
    else if (key === "n") this.app.setTool("select");
    else return false;
    return true;
  }
}
