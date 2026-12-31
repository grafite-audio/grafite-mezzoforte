// Breaks the music into systems and draws each one. Lengths are staff spaces
// and each staff has its own y, from its top line.
import font from "../../data/music-font.js";
import {compare} from "../../model/fraction.js";
import {soundsOf} from "../../model/music.js";
import {glyph, group, text} from "../scene.js";
import {textAscent, textWidth} from "../text-metrics.js";
import {interpret, restRuns} from "./interpret.js";
import {boxOfAll, drawClef, drawEvents, drawKey, drawLongRest, drawTie, drawTime, drawTuplets, lineY, SMALL_CLEF, tieGoesUp} from "./shapes.js";
import {planMeasureRest} from "./cells.js";
import {drawMarks, markSpacing} from "./marks.js";
import {baseDuration, forceFor, planLongRest, planMeasure, stretched} from "./spacing.js";

const {defaults} = font;
const THIN = defaults.thinBarlineThickness, THICK = defaults.thickBarlineThickness;
// Strokes as [offset, thickness], and where the dots of a repeat go.
const APART = defaults.thinThickBarlineSeparation, DOTS = font.glyphs.repeatDots.advance + defaults.repeatBarlineDotSeparation;
const BARLINES = {
  single: {strokes: [[0, THIN]]},
  double: {strokes: [[0, THIN], [THIN + defaults.barlineSeparation, THIN]]},
  final: {strokes: [[0, THIN], [THIN + APART, THICK]]},
  repeatEnd: {strokes: [[DOTS, THIN], [DOTS + THIN + APART, THICK]], dots: [0]},
  repeatStart: {strokes: [[0, THICK], [THICK + APART, THIN]], dots: [THICK + APART + THIN + defaults.repeatBarlineDotSeparation]},
  repeatBoth: {strokes: [[DOTS, THIN], [DOTS + THIN + APART, THICK], [DOTS + THIN + APART * 2 + THICK, THIN]],
    dots: [0, DOTS + THIN * 2 + APART * 2 + THICK + defaults.repeatBarlineDotSeparation]},
};
function drawBarline(kind, x = 0) {
  const {strokes, dots = []} = BARLINES[kind];
  return {barlines: strokes.map(([offset, thickness]) => ({x: x + offset + thickness / 2, thickness})),
    items: dots.map(offset => glyph("repeatDots", x + offset, 4, 1, {role: "repeat"})),
    width: Math.max(...strokes.map(([offset, thickness]) => offset + thickness), ...dots.map(offset => offset + font.glyphs.repeatDots.advance))};
}
const CLEF_INDENT = 1, SIGN_GAP = 0.9;
const BEFORE_CHANGE = 0.45;  // between a clef that changes and the barline
const TIGHTEST = 0.95;      // the least force that a system of several measures accepts
const LAST_FILL = 0.7;      // a last system fuller than this reaches the margin
const NUMBER_SIZE = 2;
const SILENCE = {id: undefined, notes: [], base: [1, 1], dots: 0, measureRest: true, onset: [0, 1]};
const TIE_ROOM = 1.3;       // before a note tied to the previous system

// Signs in columns, one after the other on all staves. draw(row, x) gives the
// items of one staff and their width.
function signColumns(rows) {
  const result = {rows: Array.from({length: rows}, () => []), barlines: [], width: 0};
  return {result, column(gap, draw) {
    const drawn = result.rows.map((_, i) => draw(i, result.width + gap));
    const width = Math.max(...drawn.map(item => item.width));
    if (!width) return;
    drawn.forEach((item, i) => result.rows[i].push(...item.items));
    result.width += gap + width;
  }};
}

// What stands before the notes: at the start of a system, or in the middle of
// one where something changes. A repeat that starts after new signatures, or
// at the start of a system, follows them.
function drawSigns(measure, atStart) {
  const {result, column} = signColumns(measure.staves.length);
  const {clefs} = measure;
  if (atStart) column(CLEF_INDENT, (i, x) => drawClef(clefs[i].start, x));
  if (atStart ? measure.key : measure.showKey)
    column(SIGN_GAP, (i, x) => drawKey(measure.key, measure.previousKey, clefs[i].start, x));
  if (measure.showTime) column(SIGN_GAP, (_, x) => drawTime(measure.time, x));
  if (measure.measure.repeatStart && (atStart || result.width)) {
    const bar = drawBarline("repeatStart", result.width + SIGN_GAP);
    result.barlines.push(...bar.barlines);
    column(SIGN_GAP, () => ({items: bar.items, width: bar.width}));
  }
  return result;
}

// Clefs that change with the next measure, before the barline.
function drawNextClefs({clefs}) {
  const {result, column} = signColumns(clefs.length);
  column(0, i => clefs[i].next ? drawClef(clefs[i].next, 0, SMALL_CLEF) : {items: [], width: 0});
  if (result.width) result.width += BEFORE_CHANGE;
  return result;
}

// At the end of a system, the signatures that change with the next one.
function drawWarning(measure, next) {
  const {result, column} = signColumns(measure.staves.length);
  if (!next || measure.measure.barline === "final") return result;
  if (next.showKey) column(SIGN_GAP, (i, x) => drawKey(next.key, next.previousKey, next.clefs[i].start, x));
  if (next.showTime) column(SIGN_GAP, (_, x) => drawTime(next.time, x));
  return result;
}

// The barline after a measure: `inside` a system, where a repeat that starts
// may join it, and at its `end`.
function planBarlines({measure}, next) {
  const plain = measure.barline ?? (next ? "single" : "final");
  const joined = next?.measure.repeatStart && !next.showKey && !next.showTime;
  return {
    inside: drawBarline(measure.repeatEnd ? joined ? "repeatBoth" : "repeatEnd" : joined ? "repeatStart" : plain),
    end: drawBarline(measure.repeatEnd ? "repeatEnd" : plain),
  };
}

// Chooses the breaks that suit the whole piece: the shortest path over the
// places where a system may end. A system costs more the further its springs
// are from their natural force; a last one costs more the emptier it is.
const FORCES = [TIGHTEST, 1, 1.1, 1.25, 1.5, 1.8, 2.2, 3, 4, 6];
const TOO_WIDE = 1e6;
function breakSystems(measures, widthOf) {
  // Widths of the springs up to each measure, for each of some forces.
  const sums = FORCES.map(force => {
    let total = 0;
    return [0, ...measures.map(({springs}) => total += stretched(springs, force))];
  });
  const cost = (from, to, room) => {
    const width = i => sums[i][to + 1] - sums[i][from];
    if (width(0) > room) return null;
    if (to === measures.length - 1 && width(1) < room * LAST_FILL) return 3 * (LAST_FILL - width(1) / room) ** 2;
    let i = 1;
    while (i < FORCES.length - 1 && width(i) < room) i++;
    const [low, high] = [width(i - 1), width(i)];
    const force = high > low ? FORCES[i - 1] + (FORCES[i] - FORCES[i - 1]) * (room - low) / (high - low) : 1;
    return force < 1 ? ((1 - force) * 4) ** 2 : (force - 1) ** 2;
  };
  // best[n]: the cheapest way to break the first n measures.
  const best = [{cost: 0}, ...measures.map(() => ({cost: Infinity}))];
  measures.forEach((first, from) => {
    let fixed = first.startSigns.width;
    for (let to = from; to < measures.length; to++) {
      const measure = measures[to];
      if (to > from) fixed += measures[to - 1].bars.inside.width + measure.signs.width;
      fixed += measure.lead + measure.nextClefs.width;
      const room = widthOf(from ? 1 : 0) - fixed;
      if (to > from && sums[0][to + 1] - sums[0][from] > room) break;
      const total = best[from].cost + (cost(from, to, room - measure.bars.end.width - measure.warning.width) ?? (to === from ? TOO_WIDE : Infinity));
      if (total < best[to + 1].cost) best[to + 1] = {cost: total, from};
      if (measure.measure.break) break;
    }
  });
  const systems = [];
  for (let end = measures.length; end > 0; end = best[end].from) systems.unshift(measures.slice(best[end].from, end));
  return systems.map((list, i) => {
    const last = list.at(-1);
    return {measures: list, springs: list.flatMap(measure => measure.springs), newPage: i > 0 && systems[i - 1].at(-1).measure.break === "page",
      fixed: list.reduce((total, measure) => total + measure.lead + measure.nextClefs.width, 0) + list[0].startSigns.width +
        list.slice(1).reduce((total, measure, k) => total + measure.signs.width + list[k].bars.inside.width, 0) + last.bars.end.width + last.warning.width};
  });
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
  const put = (drawn, at) => {
    drawn.rows.forEach((items, i) => rows[i].push(...items.map(item => ({...item, x: item.x + at}))));
    barlines.push(...drawn.barlines.map(bar => ({...bar, x: bar.x + at})));
  };
  const barlines = [], slots = [];
  const heads = new Map(), events = new Map(), measures = [];
  let x = 0, musicStart = 0;
  system.measures.forEach((measure, order) => {
    const signs = order ? measure.signs : measure.startSigns;
    put(signs, x);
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
    if (measure.run) {
      // One sign, and still one slot for each measure.
      const width = (x - start) / measure.run.length;
      staves.forEach((staff, i) => {
        rows[i].push(drawLongRest(measure.run.length, contentStart + 1.2, x - 1.2));
        measure.run.forEach((id, k) => slots.push({measure: id, staff: staff.id, row: i, x: start + k * width, width, status: "empty", events: [],
          content: k ? start + k * width : contentStart, columns: [], ...(k === measure.run.length - 1 && measure.measure.break && {break: measure.measure.break})}));
      });
    } else measure.staves.forEach((staff, i) => {
      const placed = measure.cells[i].flatMap(({plans, column}) => plans.map(plan => ({event: plan.event, plan, x: xs[column]})));
      // Silence, and any whole-measure rest, stand in the middle.
      const [first, second] = staff.voices;
      const rests = [first.events.length ? first.events.find(event => event.measureRest) : second.events.some(event => !event.hidden) ? null : SILENCE,
        second.events.find(event => event.measureRest)].filter(event => event && !event.hidden);
      for (const event of rests) {
        const plan = planMeasureRest(event, staff.voices.filter(voice => !voice.events.includes(event)).flatMap(voice => voice.events));
        placed.push({event, plan, x: (contentStart + x - plan.right) / 2});
      }
      const drawn = drawEvents(placed);
      rows[i].push(...measure.cells[i].flatMap(({clef, column}) => clef ? drawClef(clef.clef, xs[column] + clef.x, SMALL_CLEF).items : []));
      rows[i].push(...drawn);
      // Grace notes: right before the column of their note, or before what follows.
      const graces = placed.flatMap(({event, plan, x: at}) => {
        if (!plan.graces) return [];
        const from = plan.gracesFrom, next = measure.cells[i].find(cell => compare(cell.onset, event.onset) > 0);
        const end = next ? xs[next.column] - next.left - 0.2 : x - 0.5;
        return [...plan.graces.before.row.map(item => ({...item, x: at + from + item.x})),
          ...plan.graces.after.row.map(item => ({...item, x: end - plan.graces.after.width + item.x}))];
      });
      const small = drawEvents(graces);
      rows[i].push(...small);
      const drawings = new Map([...drawn, ...small].filter(item => item.id).map(item => [item.id, item]));
      for (const item of [...placed, ...graces])
        if (drawings.has(item.event.id)) events.set(item.event.id, {...item, row: i, drawing: drawings.get(item.event.id)});
      for (const voice of staff.voices) {
        const own = placed.filter(({event}) => voice.events.includes(event));
        rows[i].push(...drawTuplets(own, drawn));
      }
      for (const {event, plan, x: at} of [...placed, ...graces]) {
        const {size = 1} = event;
        for (const {note, x: dx} of plan.heads ?? [])
          heads.set(note.id, {event, note, row: i, left: at + dx * size, right: at + (dx + plan.width) * size,
            beyond: at + (event.dots ? plan.right : dx + plan.width) * size});
      }
      slots.push({measure: measure.id, staff: staves[i].id, row: i, x: start, width: x - start,
        content: contentStart, status: staff.status,
        events: placed.filter(({event}) => event.id).map(({event, x: at}) => ({id: event.id, voice: event.voice, onset: event.onset, x: at})),
        // Where each moment of the measure falls, for the insertion point.
        columns: measure.columns.map((onset, column) => ({onset, x: xs[column]})), ...(measure.measure.break && {break: measure.measure.break})});
    });
    put(measure.nextClefs, x);
    const end = x;
    x += measure.nextClefs.width;
    const isEnd = order === system.measures.length - 1, bar = isEnd ? measure.bars.end : measure.bars.inside;
    measures.push({id: measure.id, length: measure.length, start, content: contentStart, end, bar: x,
      columns: measure.columns.map((onset, column) => ({onset, x: xs[column]})), ending: measure.ending, times: measure.measure.repeatEnd ?? 0});
    put({...bar, rows: rows.map(() => bar.items)}, x);
    x += bar.width;
  });
  const {end: musicEnd} = measures.at(-1);
  put(system.measures.at(-1).warning, x);
  x += system.measures.at(-1).warning.width;
  drawTies(ties, heads, rows, musicStart, musicEnd);
  const [first] = system.measures, last = system.measures.at(-1);
  const {out: above, slurs, skylines} = drawMarks({events, measures, start: musicStart, end: musicEnd,
    from: {measure: first.index, onset: [0, 1]}, to: {measure: last.index + (last.run?.length ?? 1) - 1, onset: last.length}}, rows, around, staves, around.continuing);
  slurs.forEach((items, i) => rows[i].push(...items));
  if (!isFirst) {
    const label = String(first.number), labelWidth = textWidth(label, NUMBER_SIZE);
    const baseline = Math.min(-2.2, skylines[0].top(0, labelWidth) - 0.4);
    const item = group([text(label, 0, baseline, NUMBER_SIZE)],
      [0, baseline - textAscent(NUMBER_SIZE), labelWidth, NUMBER_SIZE], {role: "measure-number"});
    above[0].push(item);
    skylines[0].add(item);
  }
  const outlines = skylines.map(({boxes}) => outlineOf(boxes));
  // How far each staff reaches above its top line and below its bottom line.
  const reach = rows.map((items, i) => {
    const [, y, , height] = boxOfAll([...items, ...above[i], {box: [0, 0, 1, 4]}]);
    return {up: Math.max(0, -y), down: Math.max(0, y + height - 4)};
  });
  return {width: x, rows, above, barlines, slots, reach, outlines, fits: force !== null, newPage: system.newPage};
}

// How far a staff reaches up and down over each space of its width. It lets
// staves come close where only one of them has something in between.
const OUTLINE_MARGIN = 0.5;
function outlineOf(boxes) {
  const up = [], down = [];
  for (const [x, y, w, h] of boxes)
    for (let i = Math.max(0, Math.floor(x - OUTLINE_MARGIN)); i <= x + w + OUTLINE_MARGIN; i++) {
      up[i] = Math.max(up[i] ?? 0, -y);
      down[i] = Math.max(down[i] ?? 0, y + h - 4);
    }
  return {up, down};
}
// The room that two staves need between them. `shift` is how far the second
// one starts to the right of the first.
export function roomBetween({down}, {up}, shift = 0) {
  let room = 0;
  const by = Math.round(shift);
  for (let i = 0; i < Math.max(down.length, up.length + by); i++) room = Math.max(room, (down[i] ?? 0) + (up[i - by] ?? 0));
  return room;
}

// What drawMarks needs to know about the whole piece.
function surroundings(document, staves, measures) {
  const orders = new Map();
  measures.forEach((measure, i) => measure.staves.forEach((staff, row) => staff.voices.forEach(({events}) => {
    for (const event of events) for (const {id} of soundsOf(event)) orders.set(id, {measure: i, onset: event.onset, row});
  })));
  const rows = test => new Set(staves.map((_, row) => row).filter(test));
  return {
    marks: document.marks ?? [],
    spans: document.spans.filter(span => span.type !== "tie"),
    orderOf: id => orders.get(id),
    indexOf: new Map(measures.map(({id}, i) => [id, i])),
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
  const sameEnding = (a, b) => Boolean(a && b) && String(a.measure.ending) === String(b.measure.ending);
  const plan = (measure, i) => {
    const next = measures[i + 1], {ending} = measure.measure;
    const continues = measure.staves.some(staff => staff.voices.some(({events: [event]}) => event?.notes.some(note => tied.has(note.id))));
    const startSigns = drawSigns(measure, true);
    if (continues) startSigns.width += TIE_ROOM;
    const marks = (document.marks ?? []).filter(mark => mark.measure === measure.id);
    return {...measure, ...planMeasure(measure, base, markSpacing(measure, staves, marks)), bars: planBarlines(measure, next),
      startSigns, signs: drawSigns(measure, false), nextClefs: drawNextClefs(measure), warning: drawWarning(measure, next),
      // An ending is a run of measures with the same numbers. It closes with a
      // hook where the music goes back or stops.
      ending: ending ? {numbers: ending, starts: !sameEnding(measures[i - 1], measure), stops: !sameEnding(measure, next),
        closed: Boolean(measure.measure.repeatEnd || !next || (measure.measure.barline ?? "single") !== "single")} : null};
  };
  // A long rest begins like its first measure and ends like its last.
  const planned = [], runs = new Map(restRuns(document, measures).map(run => [run.from, run]));
  for (let i = 0; i < measures.length; i++) {
    const run = runs.get(i);
    if (!run) { planned.push(plan(measures[i], i)); continue; }
    const first = plan(measures[i], i), last = plan(measures[run.to], run.to), {barline, repeatEnd, break: ends} = last.measure;
    planned.push({...first, ...planLongRest(first), bars: last.bars, nextClefs: last.nextClefs, warning: last.warning, measure: {...first.measure, barline, repeatEnd, break: ends},
      run: measures.slice(i, run.to + 1).map(({id}) => id)});
    i = run.to;
  }
  const widthOf = i => width - indents[Math.min(i, 1)];
  const systems = breakSystems(planned, widthOf);
  const around = {ties, ...surroundings(document, staves, measures)};
  const drawn = systems.map((system, i) => drawSystem(system, staves, around, widthOf(i), i === 0, i === systems.length - 1));
  if (drawn.some(system => !system.fits)) warnings.add("measure-too-wide");
  return {systems: drawn, warnings};
}
