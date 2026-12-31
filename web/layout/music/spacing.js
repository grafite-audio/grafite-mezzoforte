// Horizontal spacing: springs that widen with the duration around shapes that
// keep their size. Lengths are staff spaces.
import {compare, subtract} from "../../model/fraction.js";
import {planCell} from "./cells.js";
import {drawClef, SMALL_CLEF} from "./shapes.js";

// LilyPond's defaults: the base duration gets 2.4 spaces, each doubling 1.2 more.
const INCREMENT = 1.2, SHORTEST = 2;
const CLEARANCE = 0.35;        // between the shapes of neighbouring events
const BEFORE_BARLINE = 0.8, AFTER_BARLINE = 1;
const CLEF_GAP = 0.6;          // around a clef inside a measure
const EMPTY_IDEAL = 9, EMPTY_MINIMUM = 5;

const toNumber = ([n, d]) => n / d;
const key = onset => onset.join("/");

export function idealSpace(duration, base) {
  const ratio = duration / base;
  return INCREMENT * (ratio < 1 ? SHORTEST - 1 + ratio : SHORTEST + Math.log2(ratio));
}

// The events of a staff that take horizontal space.
const spaced = staff => staff.voices.flatMap(voice => voice.events).filter(event => !event.measureRest && !event.hidden);

// The base is the shortest duration of most measures, an eighth at most.
export function baseDuration(measures) {
  const counts = new Map();
  for (const {staves} of measures) {
    const durations = staves.flatMap(staff => spaced(staff).map(event => toNumber(event.duration)));
    if (!durations.length) continue;
    const shortest = Math.min(...durations);
    counts.set(shortest, (counts.get(shortest) ?? 0) + 1);
  }
  const [common] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [1 / 8];
  return Math.min(common, 1 / 8);
}

const LONG_REST = {ideal: 11, minimum: 7};
export const planLongRest = measure => ({columns: [], cells: measure.staves.map(() => []), lead: 0, springs: [LONG_REST]});

// Columns hold the events that start together, on all staves.
// `extra` holds the texts and the moments that marks add, see marks.js. A clef
// inside the measure belongs to the cell that follows it on its staff.
export function planMeasure(measure, base, extra = {tracks: [], onsets: []}) {
  const onsets = new Map();
  let end = measure.length;
  const staves = measure.staves.map((staff, row) => {
    const cells = new Map();
    for (const event of spaced(staff)) {
      const at = key(event.onset);
      onsets.set(at, event.onset);
      cells.set(at, [...(cells.get(at) ?? []), event]);
      const until = subtract(event.onset, [-event.duration[0], event.duration[1]]);
      if (compare(until, end) > 0) end = until;
    }
    const planned = [...cells.values()].map(events => ({onset: events[0].onset, ...planCell(events)}));
    for (const {onset, clef} of measure.clefs?.[row].inside ?? []) {
      onsets.set(key(onset), onset);
      let cell = planned.find(item => compare(item.onset, onset) === 0);
      if (!cell) planned.push(cell = {onset, plans: [], left: 0, right: 0});
      cell.left += CLEF_GAP + drawClef(clef, 0, SMALL_CLEF).width;
      cell.clef = {clef, x: -cell.left};
      cell.left += CLEF_GAP - CLEARANCE;
    }
    return planned.sort((a, b) => compare(a.onset, b.onset));
  });
  for (const onset of extra.onsets) onsets.set(key(onset), onset);
  const columns = [...onsets.values()].sort(compare);
  if (!columns.length) return {columns, cells: staves, lead: 0, springs: [{ideal: EMPTY_IDEAL, minimum: EMPTY_MINIMUM}]};
  const index = new Map(columns.map((onset, i) => [key(onset), i]));
  const springs = columns.map((onset, i) =>
    ({ideal: idealSpace(toNumber(subtract(columns[i + 1] ?? end, onset)), base), minimum: 0}));
  const rods = [];
  let lead = AFTER_BARLINE;
  for (const cells of staves)
    cells.forEach((cell, i) => {
      cell.column = index.get(key(cell.onset));
      if (cell.column === 0) lead = Math.max(lead, AFTER_BARLINE * 0.6 + cell.left);
      const next = cells[i + 1];
      rods.push({from: cell.column, to: next ? index.get(key(next.onset)) : columns.length,
        length: cell.right + (next ? next.left + CLEARANCE : BEFORE_BARLINE)});
    });
  for (const track of extra.tracks)
    track.forEach((item, i) => {
      const from = index.get(key(item.onset)), next = track[i + 1];
      if (from === undefined) return;
      if (from === 0) lead = Math.max(lead, item.left + 0.3);
      rods.push({from, to: next ? index.get(key(next.onset)) ?? columns.length : columns.length, length: item.right + (next?.left ?? 0)});
    });
  // Short rods first: long ones only add what is still missing.
  rods.sort((a, b) => (a.to - a.from) - (b.to - b.from));
  for (const {from, to, length} of rods) {
    const covered = springs.slice(from, to);
    const missing = length - covered.reduce((total, spring) => total + spring.minimum, 0);
    if (missing <= 0) continue;
    const ideal = covered.reduce((total, spring) => total + spring.ideal, 0);
    for (const spring of covered) spring.minimum += missing * spring.ideal / ideal;
  }
  return {columns, cells: staves, lead, springs};
}

export const stretched = (springs, force) =>
  springs.reduce((total, {ideal, minimum}) => total + Math.max(minimum, ideal * force), 0);

// The force that makes the springs fill a width. Null when they cannot fit.
export function forceFor(springs, width) {
  if (stretched(springs, 0) > width) return null;
  let low = 0, high = 1;
  while (stretched(springs, high) < width) high *= 2;
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2;
    if (stretched(springs, middle) < width) low = middle; else high = middle;
  }
  return high;
}
