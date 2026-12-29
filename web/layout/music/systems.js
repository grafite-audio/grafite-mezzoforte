// Breaks the music into systems and draws each one. Lengths are staff spaces
// and each staff has its own y, from its top line.
import font from "../../data/music-font.js";
import {group, text} from "../scene.js";
import {textAscent, textWidth} from "../text-metrics.js";
import {interpret} from "./interpret.js";
import {boxOfAll, drawClef, drawEvents, drawKey, drawTie, drawTime, drawTuplets, lineY, tieGoesUp} from "./shapes.js";
import {planMeasureRest} from "./cells.js";
import {drawMarks, markSpacing} from "./marks.js";
import {baseDuration, forceFor, planMeasure, stretched} from "./spacing.js";

const {defaults} = font;
const THIN = defaults.thinBarlineThickness, THICK = defaults.thickBarlineThickness;
const BARLINES = {
  single: [[0, THIN]],
  double: [[0, THIN], [THIN + defaults.barlineSeparation, THIN]],
  final: [[0, THIN], [THIN + defaults.thinThickBarlineSeparation, THICK]],
};
const barlineWidth = kind => BARLINES[kind].at(-1)[0] + BARLINES[kind].at(-1)[1];
const CLEF_INDENT = 1, SIGN_GAP = 0.9;
const TIGHTEST = 0.95;      // force at which one more measure is still accepted
const LAST_FILL = 0.7;      // a last system fuller than this reaches the margin
const NUMBER_SIZE = 2;
const SILENCE = {id: undefined, notes: [], base: [1, 1], dots: 0, measureRest: true, onset: [0, 1]};
const TIE_ROOM = 1.3;       // before a note tied to the previous system

// Clef, key and time before the notes: at the start of a system, or in the
// middle of one where something changes.
function drawSigns(measure, staves, atStart) {
  const rows = staves.map(() => []);
  let x = 0;
  const column = (gap, draw) => {
    const results = staves.map((staff, i) => draw(staff, x + gap, i));
    const width = Math.max(...results.map(result => result.width));
    if (!width) return;
    results.forEach((result, i) => rows[i].push(...result.items));
    x += gap + width;
  };
  if (atStart) column(CLEF_INDENT, (staff, at) => drawClef(staff.clef, at));
  if (atStart ? measure.key : measure.showKey)
    column(SIGN_GAP, (staff, at) => drawKey(measure.key, measure.previousKey, staff.clef, at));
  if (measure.showTime) column(SIGN_GAP, (_, at) => drawTime(measure.time, at));
  return {rows, width: x};
}

// Fills one system at a time.
function breakSystems(measures, widthOf) {
  const systems = [];
  let current = null;
  for (const measure of measures) {
    const extra = measure.lead + measure.barWidth;
    if (current) {
      const springs = [...current.springs, ...measure.springs];
      const fixed = current.fixed + measure.signs.width + extra;
      if (fixed + stretched(springs, TIGHTEST) <= widthOf(systems.length - 1)) {
        Object.assign(current, {springs, fixed});
        current.measures.push(measure);
        continue;
      }
    }
    current = {measures: [measure], springs: measure.springs, fixed: measure.startSigns.width + extra};
    systems.push(current);
  }
  return systems;
}

// Ties whose two notes are in the system, and the halves of those that
// continue on another one.
function drawTies(ties, heads, rows, start, end) {
  for (const {id, from, to} of ties) {
    const a = heads.get(from), b = heads.get(to);
    if (!a && !b) continue;
    const {event, note, row} = a ?? b;
    const up = tieGoesUp({event, note});
    // Ties of outer notes start above the head, those inside a chord beside it.
    const outer = up ? note === event.notes.at(-1) : note === event.notes[0];
    const inset = outer ? 0.45 : -0.15;
    const x1 = !a ? start - TIE_ROOM + 0.3 : outer ? a.right - inset : a.beyond + 0.15, x2 = b ? b.left + inset : end - 0.2;
    const y = lineY(note.position) + (up ? -1 : 1) * (outer ? 0.65 : 0.2);
    rows[row].push(drawTie(x1, Math.max(x2, x1 + 1), y, up, {id}));
  }
}

function drawSystem(system, staves, {ties, ...around}, width, isFirst, isLast) {
  const available = width - system.fixed;
  const natural = stretched(system.springs, 1);
  let force = forceFor(system.springs, available), squeeze = 1;
  if (force === null) squeeze = Math.max(0, available) / stretched(system.springs, 0);
  else if (isLast && natural < available * LAST_FILL) force = 1;
  const rows = staves.map(() => []);       // music of each staff
  const barlines = [], slots = [];
  const heads = new Map(), events = new Map(), measures = [];
  let x = 0, musicStart = 0;
  system.measures.forEach((measure, order) => {
    const signs = order ? measure.signs : measure.startSigns;
    signs.rows.forEach((items, i) => rows[i].push(...items.map(item => ({...item, x: item.x + x}))));
    const start = x;
    x += signs.width;
    const contentStart = x;
    if (!order) musicStart = x;
    x += measure.lead;
    const xs = measure.springs.map(spring => {
      const at = x;
      x += force === null ? spring.minimum * squeeze : Math.max(spring.minimum, spring.ideal * force);
      return at;
    });
    measure.staves.forEach((staff, i) => {
      const placed = measure.cells[i].flatMap(({plans, column}) => plans.map(plan => ({event: plan.event, plan, x: xs[column]})));
      // A silent first voice, and any whole-measure rest, stand in the middle.
      const [first, second] = staff.voices;
      const rests = [first.events.length ? first.events.find(event => event.measureRest) : {...SILENCE, forced: first.forced},
        second.events.find(event => event.measureRest)].filter(event => event && !event.hidden);
      for (const event of rests) {
        const plan = planMeasureRest(event, staff.voices.filter(voice => voice.forced !== event.forced).flatMap(voice => voice.events));
        placed.push({event, plan, x: (contentStart + x - plan.right) / 2});
      }
      const drawn = drawEvents(placed);
      rows[i].push(...drawn);
      const drawings = new Map(drawn.filter(item => item.id).map(item => [item.id, item]));
      for (const item of placed)
        if (drawings.has(item.event.id)) events.set(item.event.id, {...item, row: i, drawing: drawings.get(item.event.id)});
      for (const voice of staff.voices) {
        const own = placed.filter(({event}) => voice.events.includes(event));
        rows[i].push(...drawTuplets(own, drawn));
      }
      for (const {event, plan, x: at} of placed)
        for (const {note, x: dx} of plan.heads ?? [])
          heads.set(note.id, {event, note, row: i, left: at + dx, right: at + dx + plan.width,
            beyond: event.dots ? at + plan.right : at + dx + plan.width});
      slots.push({measure: measure.id, staff: staves[i].id, row: i, x: start, width: x - start,
        content: contentStart, status: staff.status,
        events: placed.filter(({event}) => event.id).map(({event, x: at}) => ({id: event.id, voice: event.voice, onset: event.onset, x: at})),
        // Where each moment of the measure falls, for the insertion point.
        columns: measure.columns.map((onset, column) => ({onset, x: xs[column]}))});
    });
    measures.push({id: measure.id, length: measure.length, start, content: contentStart, end: x,
      columns: measure.columns.map((onset, column) => ({onset, x: xs[column]}))});
    barlines.push(...BARLINES[measure.barline].map(([offset, thickness]) => ({x: x + offset + thickness / 2, thickness})));
    x += measure.barWidth;
  });
  drawTies(ties, heads, rows, musicStart, x - system.measures.at(-1).barWidth);
  const [first] = system.measures, last = system.measures.at(-1);
  const {out: above, slurs, skylines} = drawMarks({events, measures, start: musicStart, end: x - last.barWidth,
    from: {measure: first.index, onset: [0, 1]}, to: {measure: last.index, onset: last.length}}, rows, around, staves, around.continuing);
  slurs.forEach((items, i) => rows[i].push(...items));
  if (!isFirst) {
    const label = String(first.number), labelWidth = textWidth(label, NUMBER_SIZE);
    const baseline = Math.min(-2.2, skylines[0].top(0, labelWidth) - 0.4);
    above[0].push(group([text(label, 0, baseline, NUMBER_SIZE)],
      [0, baseline - textAscent(NUMBER_SIZE), labelWidth, NUMBER_SIZE], {role: "measure-number"}));
  }
  // How far each staff reaches above its top line and below its bottom line.
  const reach = rows.map((items, i) => {
    const [, y, , height] = boxOfAll([...items, ...above[i], {box: [0, 0, 1, 4]}]);
    return {up: Math.max(0, -y), down: Math.max(0, y + height - 4)};
  });
  return {width: x, rows, above, barlines, slots, reach, fits: force !== null};
}

// What drawMarks needs to know about the whole piece.
function surroundings(document, staves, measures) {
  const orders = new Map();
  measures.forEach((measure, i) => measure.staves.forEach((staff, row) => staff.voices.forEach(({events}) => {
    for (const {id, onset} of events) orders.set(id, {measure: i, onset, row});
  })));
  const rows = test => new Set(staves.map((_, row) => row).filter(test));
  return {
    marks: document.marks ?? [],
    spans: document.spans.filter(span => span.type !== "tie"),
    orderOf: id => orders.get(id),
    lyricStaves: rows(row => measures.some(measure => measure.staves[row].voices.some(voice => voice.events.some(({event}) => event.lyrics?.length)))),
    // In a part with several staves, fingering of the last one goes below.
    lowerStaves: rows(row => staves[row].part.staves.length > 1 && staves[row].part.staves.at(-1).id === staves[row].id),
    continuing: new Map(),
  };
}

// Returns the systems, ready to be placed on pages, and warnings. `indents`
// are the widths kept for the names of the parts, on the first system and on
// the others.
export function layoutSystems(document, width, indents = [0, 0]) {
  const {staves, measures, ties, warnings} = interpret(document);
  const base = baseDuration(measures);
  const tied = new Set(ties.map(tie => tie.to));
  const planned = measures.map((measure, i) => {
    const continues = measure.staves.some(staff => staff.voices.some(({events: [event]}) => event?.notes.some(note => tied.has(note.id))));
    const startSigns = drawSigns(measure, staves, true);
    if (continues) startSigns.width += TIE_ROOM;
    const barline = measure.measure.barline ?? (i === measures.length - 1 ? "final" : "single");
    const marks = (document.marks ?? []).filter(mark => mark.measure === measure.id);
    return {...measure, ...planMeasure(measure, base, markSpacing(measure, staves, marks)), barline, barWidth: barlineWidth(barline),
      startSigns, signs: drawSigns(measure, staves, false)};
  });
  const widthOf = i => width - indents[Math.min(i, 1)];
  const systems = breakSystems(planned, widthOf);
  const around = {ties, ...surroundings(document, staves, measures)};
  const drawn = systems.map((system, i) => drawSystem(system, staves, around, widthOf(i), i === 0, i === systems.length - 1));
  if (drawn.some(system => !system.fits)) warnings.add("measure-too-wide");
  return {systems: drawn, warnings};
}
