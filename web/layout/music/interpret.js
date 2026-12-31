// First step of the music layout: what the notes mean on paper. It decides
// accidentals, stem directions and beam groups, but no positions.
import {add, compare, fraction, notated} from "../../model/fraction.js";
import {GRACE_SIZE, MIDDLE} from "./cells.js";
import {clefFinder, contentEnd, keyAlter, measureContexts, soundsOf, staffList, staffPosition, timeline, voiceFinder}
  from "../../model/music.js";

const ACCIDENTALS = {"-2": "accidentalDoubleFlat", "-1": "accidentalFlat", 0: "accidentalNatural",
  1: "accidentalSharp", 2: "accidentalDoubleSharp"};

// Where beams may start again, as window lengths that repeat over the
// measure: `eighths` for groups of eighths only, `beats` for shorter notes.
function beamWindows([beats, unit]) {
  const size = (n, d) => fraction(n, d);
  if (unit >= 8 && beats % 3 === 0) return {eighths: [size(3, unit)], beats: [size(3, unit)]};
  if (unit === 8) {
    // 5/8 is 3+2 and 7/8 is 2+2+3.
    const groups = beats === 5 ? [3, 2] : beats === 7 ? [2, 2, 3] : [2];
    return {eighths: groups.map(n => size(n, 8)), beats: groups.map(n => size(n, 8))};
  }
  const beat = unit <= 4 ? [1, 4] : size(1, unit);
  const wide = unit === 2 || (unit === 4 && beats % 2 === 0) ? [1, 2] : unit === 4 && beats === 3 ? [3, 4] : beat;
  return {eighths: [wide], beats: [beat]};
}

// A number that is the same for all points inside one window.
function windowOf(onset, windows) {
  let start = [0, 1];
  for (let i = 0; ; i++) {
    start = add(start, windows[i % windows.length]);
    if (compare(onset, start) < 0) return i;
  }
}

const flagsOf = base => Math.max(0, Math.log2(base[1] / base[0]) - 2);

// Marks consecutive short notes of one window with the same `beam` list.
function beam(events, time) {
  const windows = beamWindows(time);
  const split = (run, sizes) => {
    const groups = [];
    let last = null;
    for (const event of run) {
      const index = windowOf(event.onset, sizes);
      if (index !== last) groups.push([]);
      last = index;
      groups.at(-1).push(event);
    }
    return groups;
  };
  let run = [], tuplet = null;
  const flush = () => {
    for (const wide of split(run, windows.eighths)) {
      const plain = wide.every(event => event.flags === 1 && !event.event.ratio);
      for (const group of plain ? [wide] : split(wide, windows.beats))
        if (group.length > 1) for (const event of group) event.beam = group;
    }
    run = [];
  };
  for (const event of events) {
    // Beams do not cross the edge of a tuplet.
    if (event.tuplet !== tuplet) flush();
    ({tuplet} = event);
    if (event.notes.length && event.flags) run.push(event);
    else flush();
  }
  flush();
}

function direct(notes) {
  // The note farthest from the middle line decides; a tie goes down.
  const far = notes.reduce((best, note) => {
    const distance = note.position - MIDDLE;
    return Math.abs(distance) > Math.abs(best) || (Math.abs(distance) === Math.abs(best) && distance > 0) ? distance : best;
  }, 0);
  return far < 0 ? "up" : "down";
}

const STATUS = ["incomplete", "complete", "overfull"];

// Grace notes are small events without a duration of their own. Their stems go
// up, except in a second voice.
function interpretGraces(list, voice, forced, notesOf) {
  const events = (list ?? []).map(small => {
    const {base, dots} = notated(small.dur);
    return {event: small, id: small.id, voice, forced: null, size: GRACE_SIZE, slash: Boolean(small.slash), onset: [0, 1], duration: small.dur,
      base, dots, notes: notesOf(small), flags: flagsOf(base), stem: compare(base, [1, 1]) < 0 ? forced ?? "up" : null, beam: null};
  });
  if (events.length > 1 && events.every(event => event.flags)) for (const event of events) event.beam = events;
  return events;
}

// Interprets the voices of one staff in one measure. With two voices the
// first has its stems up and the second down; a second voice without a first
// is alone on the staff. `clefAt` gives the clef of a moment.
function interpretStaff(sources, context, clefAt, tied, joined) {
  const two = Boolean(sources[0]?.events.length) && Boolean(sources[1]?.events.some(event => !event.hidden));
  const voices = sources.map((voice, i) => {
    const items = timeline(voice?.events ?? [], context.length);
    const forced = two ? ["up", "down"][i] : null;
    const events = items.map(({event, onset, duration}) => {
      const {base, dots} = event.rest === "measure" ? {base: [1, 1], dots: 0} : notated(event.dur);
      const notesOf = ({notes = []}) => notes.map(note => ({id: note.id, note, position: staffPosition(note, clefAt(onset)), accidental: null, tied: joined.has(note.id)}))
        .sort((a, b) => a.position - b.position);
      const notes = notesOf(event), [grace, after] = [event.grace, event.after].map(list => interpretGraces(list, i + 1, forced, notesOf));
      return {event, grace, after, id: event.id, voice: i + 1, forced, hidden: Boolean(event.rest && event.hidden), tuplet: event.tuplet ?? null,
        onset, duration, base, dots, notes, flags: flagsOf(base), measureRest: event.rest === "measure", stem: null, beam: null};
    });
    beam(events, context.time);
    for (const event of events)
      if (event.notes.length && compare(event.base, [1, 1]) < 0)
        event.stem = forced ?? direct(event.beam ? event.beam.flatMap(member => member.notes) : event.notes);
    return {events, forced, status: events.length ? STATUS[compare(contentEnd(items), context.length) + 1] : "empty"};
  });

  // Accidentals hold for the whole staff, in the order in which notes sound.
  const altered = new Map();
  const inOrder = voices.flatMap(voice => voice.events).sort((a, b) => compare(a.onset, b.onset) || a.voice - b.voice);
  for (const {notes} of inOrder.flatMap(soundsOf))
    for (const item of notes) {
      const {step, octave, alter} = item.note;
      // A tied note repeats no accidental, and gives none to later notes.
      if (tied.has(item.id)) continue;
      if (alter !== (altered.get(step + octave) ?? keyAlter(context.key, step))) item.accidental = ACCIDENTALS[alter];
      altered.set(step + octave, alter);
    }
  const found = new Set(voices.map(voice => voice.status));
  return {voices, two, status: ["overfull", "incomplete", "complete"].find(status => found.has(status)) ?? "empty"};
}

// Ties between notes of the same pitch. Others make no sense and are ignored.
export function findTies(document) {
  const ties = document.spans.filter(span => span.type === "tie");
  if (!ties.length) return [];
  const notes = new Map(document.voices.flatMap(voice => voice.events.flatMap(event =>
    soundsOf(event).flatMap(({notes = []}) => notes).map(note => [note.id, `${note.step}${note.alter} ${note.octave}`]))));
  return ties.filter(({from, to}) => notes.has(from) && notes.get(from) === notes.get(to));
}

export function interpret(document) {
  const staves = staffList(document);
  const find = voiceFinder(document);
  const warnings = new Set();
  if (document.voices.some(voice => voice.voice > 2)) warnings.add("two-voices-only");
  if (document.voices.some(voice => voice.events.some(event => event.ratio && !event.tuplet))) warnings.add("no-tuplet-marks");
  const ties = findTies(document);
  const tied = new Set(ties.map(tie => tie.to)), joined = new Set(ties.flatMap(tie => [tie.from, tie.to]));
  const clefs = clefFinder(document);
  const measures = measureContexts(document).map((context, i, all) => ({
    ...context,
    showTime: context.measure.time !== undefined,
    showKey: context.key !== context.previousKey,
    clefs: staves.map(staff => ({
      start: clefs.at(context.id, staff.id),
      inside: clefs.changes(context.id, staff.id).filter(({onset}) => onset[0] > 0 && compare(onset, context.length) < 0),
      // A clef that changes with the next measure stands before the barline.
      next: all[i + 1] && clefs.at(all[i + 1].id, staff.id) !== clefs.at(context.id, staff.id, context.length)
        ? clefs.at(all[i + 1].id, staff.id) : null,
    })),
    staves: staves.map(staff => interpretStaff([1, 2].map(number => find(context.id, staff.id, number)), context,
      onset => clefs.at(context.id, staff.id, onset), tied, joined)),
  }));
  return {staves, measures, ties, warnings};
}

// Runs of empty measures that one sign can stand for: [{from, to}], both
// included. Nothing may begin, change or be written inside one.
export function restRuns(document, measures) {
  if (!document.style.multiRests) return [];
  const order = new Map(measures.map(({id}, i) => [id, i])), marked = new Set();
  for (const {measure, until} of document.marks ?? [])
    for (let i = order.get(measure); i <= order.get(until?.measure ?? measure); i++) marked.add(i);
  const silent = ({events}) => events.every(({event}) => event.rest === "measure" && !event.articulations);
  const isEmpty = (measure, i) => !marked.has(i) && !measure.measure.length && !measure.measure.ending &&
    measure.clefs.every(({inside}) => !inside.length) && measure.staves.every(staff => staff.voices.every(silent));
  const goesOn = (a, b) => !b.showTime && !b.showKey && !b.measure.repeatStart && !a.measure.repeatEnd && !a.measure.break &&
    (a.measure.barline ?? "single") === "single" && a.clefs.every(({next}) => !next);
  const runs = [];
  for (let from = 0; from < measures.length; from++) {
    let to = from;
    if (!isEmpty(measures[from], from)) continue;
    while (measures[to + 1] && isEmpty(measures[to + 1], to + 1) && goesOn(measures[to], measures[to + 1])) to++;
    if (to > from) runs.push({from, to});
    from = to;
  }
  return runs;
}

// Which way a lone short beam points: towards the note it completes a beat with.
export function stubPointsRight(event) {
  const position = event.beam.indexOf(event);
  if (position === 0) return true;
  if (position === event.beam.length - 1) return false;
  const double = add(event.duration, event.duration);
  return (event.onset[0] * double[1]) % (event.onset[1] * double[0]) === 0;
}
