// Everything written around the notes: slurs, fingering, dynamics, hairpins,
// lyrics, chord symbols, tempo marks. Each kind is placed outside the ones
// before it. Lengths are staff spaces, and every staff has its own y.
import font from "../../data/music-font.js";
import {compare, notated} from "../../model/fraction.js";
import {glyph, group, line, path, place, text} from "../scene.js";
import {textAscent, textWidth} from "../text-metrics.js";
import {boxOf, boxOfAll, drawEvents, leaves, lineY} from "./shapes.js";
import {planEvent} from "./cells.js";

const {defaults, glyphs} = font;
const HEAD_CENTRE = glyphs.noteheadBlack.bbox[2] / 2;
const SIZES = {lyric: 2, chord: 2.2, tempo: 2.3, direction: 2, fingering: 1.6};
const VERSE_STEP = 2.4, SYLLABLE_GAP = 0.7, HYPHEN = 0.7, HYPHEN_ROOM = 1.6;
const LETTERS = {p: "dynamicPiano", m: "dynamicMezzo", f: "dynamicForte", s: "dynamicSforzando", r: "dynamicRinforzando", z: "dynamicZ"};
const ENDING = {size: 1.7, hook: 2, gap: 0.5};    // brackets over first and second endings
const WORD_GAP = 0.6;       // beside words
const DYNAMIC_HALF = 1.2;    // half the height kept for a line of dynamics

// ---- What marks look like ----

// Flats and sharps typed as letters become signs: Bb7 and F#m.
export const chordText = value => value.replace(/(^|\/)([A-G])b/g, "$1$2♭").replace(/b(?=\d)/g, "♭").replace(/#/g, "♯");

// A line of text around x. `anchor` 0 starts at x, 0.5 is centred, 1 ends there.
function words(content, x, baseline, size, {anchor = 0, ...style} = {}) {
  const width = textWidth(content, size, style);
  const left = x - width * anchor;
  return group([text(content, left, baseline, size, style)], [left, baseline - textAscent(size, style), width, size * 1.15]);
}

export function dynamicSign(value, centre, baseline) {
  const names = [...value].map(letter => LETTERS[letter]);
  const width = names.reduce((total, name) => total + glyphs[name].advance, 0);
  let x = centre - width / 2;
  return names.map(name => { const item = glyph(name, x, baseline, 1); x += glyphs[name].advance; return item; });
}

function tempoSign(mark, x, baseline) {
  const items = [];
  let at = x;
  const write = (content, style) => {
    const item = words(content, at, baseline, SIZES.tempo, style);
    items.push(item);
    at = item.box[0] + item.box[2];
  };
  if (mark.text) write(mark.text, {bold: true});
  if (mark.beat && mark.bpm) {
    if (mark.text) at += 0.8;
    // A small note, then the number of beats per minute.
    const {base, dots} = notated(mark.beat);
    const event = {base, dots, notes: [{position: 1}], stem: base[1] > 1 ? "up" : null, forced: null, beam: null,
      flags: Math.max(0, Math.log2(base[1] / base[0]) - 2)};
    const scale = 0.7, [note] = drawEvents([{event, plan: planEvent(event), x: 0}]);
    items.push(place(group(note.items.map(({id: _, ...item}) => item), note.box), scale, at, baseline - lineY(1) * scale - 0.3));
    at += (note.box[0] + note.box[2]) * scale + 0.4;
    write(`= ${mark.bpm}`, {});
  }
  return items;
}

// ---- Room that marks need between the notes ----

// Texts that must not touch along a staff, and moments that need a column.
export function markSpacing(measure, staves, marks) {
  const tracks = [], onsets = [];
  for (const mark of marks) if (!mark.until && compare(mark.onset, measure.length) < 0) onsets.push(mark.onset);
  staves.forEach((staff, i) => {
    for (const voice of measure.staves[i].voices)
      for (const verse of new Set(voice.events.flatMap(({event}) => (event.lyrics ?? []).map(lyric => lyric.verse))))
        tracks.push(voice.events.flatMap(({event, onset}) => (event.lyrics ?? []).filter(lyric => lyric.verse === verse).map(lyric => {
          const half = textWidth(lyric.text, SIZES.lyric) / 2;
          return {onset, left: half - HEAD_CENTRE, right: half + HEAD_CENTRE + (lyric.hyphen ? HYPHEN_ROOM : SYLLABLE_GAP)};
        })));
    const chords = marks.filter(mark => mark.type === "chord" && mark.staff === staff.id && compare(mark.onset, measure.length) < 0)
      .sort((a, b) => compare(a.onset, b.onset));
    if (chords.length) tracks.push(chords.map(({onset, text: value}) =>
      ({onset, left: 0, right: textWidth(chordText(value), SIZES.chord) + SYLLABLE_GAP})));
  });
  return {tracks, onsets};
}

// ---- Placing ----

// The outline of what is already drawn on a staff.
class Skyline {
  constructor(items) { this.boxes = items.flatMap(leaves).map(boxOf); }
  add(...items) { this.boxes.push(...items.flatMap(leaves).map(boxOf)); }
  #over(x1, x2) { return this.boxes.filter(([x, , w]) => x < x2 && x + w > x1); }
  top(x1, x2, limit = 0) { return Math.min(limit, ...this.#over(x1, x2).map(box => box[1])); }
  bottom(x1, x2, limit = 4) { return Math.max(limit, ...this.#over(x1, x2).map(box => box[1] + box[3])); }
}

const shifted = (item, offset) => offset ? place(item, 1, offset.dx, offset.dy) : item;
const marked = (items, id, role, offset) => shifted(group(items, boxOfAll(items), {id, role}), offset);

// The top or bottom of heads, stem and articulations: where a slur may start.
function edgeOf({drawing, fingers = []}, up) {
  const boxes = [...drawing.items, ...fingers].filter(item => item.kind === "line" ? item.width < defaults.legerLineThickness
    : !/^(accidental|augmentation|flag)/.test(item.name)).map(boxOf);
  return up ? Math.min(...boxes.map(box => box[1])) : Math.max(...boxes.map(box => box[1] + box[3]));
}
// Syllables keep to the column even when a second voice pushes a head aside.
const syllableCentre = ({x, plan}) => x + (plan.width ?? 0) / 2;
const centreOf = ({x, plan, event: {size = 1}}) => x + ((plan.shift ?? 0) + (plan.width ?? 0) / 2) * size;

export const bezier = ([a, b, c, d], t) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

// Ways to clear what is under a slur, the least visible first: how much rounder it
// is at its start and at its end, and how far each end leaves its note.
const STEPS = [0, 0.4, 0.8, 1.3, 1.9, 2.6, 3.5, 4.6, 6], LIFTS = [0, 0.25, 0.5, 0.8, 1.2, 1.8, 2.6, 4, 6, 9];
const SLUR_WAYS = STEPS.flatMap(first => STEPS.flatMap(second => LIFTS.flatMap(start => LIFTS.map(end => ({first, second, start, end,
  cost: Math.max(first, second) + Math.abs(first - second) * 0.6 + (start + end) * 1.6})))))
  .filter(({first, second, start, end}) => Math.abs(first - second) <= 2 && (!start || !end || Math.max(start, end) <= 2 * Math.min(start, end))).sort((a, b) => a.cost - b.cost);

function drawSlur(x1, y1, x2, y2, up, skyline) {
  const sign = up ? -1 : 1, width = Math.max(x2 - x1, 1);
  // A steep slur starts further out on its inner side.
  const steep = width * 0.8;
  if (Math.abs(y2 - y1) > steep) {
    const outer = up ? Math.min(y1, y2) : Math.max(y1, y2);
    if (y1 !== outer) y1 = outer - sign * steep; else y2 = outer - sign * steep;
  }
  const between = skyline.boxes.filter(([x, , w]) => x + w > x1 + 0.7 && x < x2 - 0.7);
  const shoulder = Math.min(width * 0.3, 6);
  const natural = Math.min(0.9 + width * 0.05, 2.2), roundest = Math.max(2, width * 0.25);
  const xs = [x1, x1 + shoulder, x2 - shoulder, x2];
  // The points of the curve, and how far out it has to be at each.
  const points = [];
  const count = Math.max(24, Math.min(120, Math.ceil(width / 0.6)));      // no head falls between two points
  for (let i = 0; i <= count; i++) {
    const t = 0.02 + 0.96 * i / count, x = bezier(xs, t), air = t < 0.04 || t > 0.96 ? 0.15 : 0.35, under = between.filter(([left, , w]) => x > left - 0.15 && x < left + w + 0.15);
    if (under.length) points.push({t, least: up ? Math.max(...under.map(([, top]) => air - top)) : Math.max(...under.map(([, top, , h]) => top + h + air))});
  }
  const shapeOf = ({first, second, start, end}) => {
    const a = y1 + sign * start, b = y2 + sign * end;
    return [a, a + sign * (natural + first) / 0.75, b + sign * (natural + second) / 0.75, b];
  };
  // Where nothing else helps, the whole slur moves out.
  const lifted = () => {
    const ys = shapeOf(SLUR_WAYS[0]), lift = Math.max(0, ...points.map(({t, least}) => least - bezier(ys, t) * sign));
    return {first: 0, second: 0, start: lift, end: lift};
  };
  const clears = ys => points.every(({t, least}) => bezier(ys, t) * sign >= least);
  const way = SLUR_WAYS.find(item => natural + Math.max(item.first, item.second) <= roundest && clears(shapeOf(item))) ?? SLUR_WAYS.find(item => clears(shapeOf(item))) ?? lifted();
  const middle = shapeOf(way);
  [y1, y2] = [middle[0], middle[3]];
  const rounds = [natural + way.first, natural + way.second];
  const {slurEndpointThickness: thin, slurMidpointThickness: thick} = defaults;
  const outer = rounds.map(height => sign * (height + thick / 2) / 0.75), inner = rounds.map(height => sign * (height - thick / 2) / 0.75);
  const curve = path([["M", x1, y1], ["C", x1 + shoulder, y1 + outer[0], x2 - shoulder, y2 + outer[1], x2, y2], ["L", x2, y2 - sign * thin / 2],
    ["C", x2 - shoulder, y2 + inner[1], x1 + shoulder, y1 + inner[0], x1, y1 - sign * thin / 2], ["Z"]]);
  // Later signs keep clear of the curve, not of the whole box around it.
  const pieces = 12, ys = [y1, y1 + outer[0], y2 + outer[1], y2];
  const shape = Array.from({length: pieces}, (_, i) =>
    line(bezier(xs, i / pieces), bezier(ys, i / pieces), bezier(xs, (i + 1) / pieces), bezier(ys, (i + 1) / pieces), thick));
  return {curve, shape};
}

// `system` gives: events (id -> {event, plan, x, row, order, drawing}), measures
// [{id, start, content, end, bar, columns: [{onset, x}], ending, times}], from and to (the
// orders of its first and last moments), start and end of the music. Slurs
// come back on their own, because they belong to the music layer.
// `continuing` remembers, from one system to the next, words sung on.
export function drawMarks(system, rows, {spans, marks, orderOf, indexOf, lyricStaves, lowerStaves}, staves, continuing) {
  const out = rows.map(() => []), slurs = rows.map(() => []);
  const skylines = rows.map(items => new Skyline(items));
  const add = (row, item, ...boxes) => { out[row].push(item); skylines[row].add(...boxes.length ? boxes : [item]); };
  const events = [...system.events.values()];
  const inRow = row => events.filter(entry => entry.row === row && entry.event.id && !entry.event.size);
  const measureOf = new Map(system.measures.map(measure => [measure.id, measure]));
  const rowOf = new Map(staves.map((staff, i) => [staff.id, i]));
  const here = marks.filter(mark => !mark.until && measureOf.has(mark.measure) && rowOf.has(mark.staff)).map(mark => {
    const {columns, content, end} = measureOf.get(mark.measure);
    const x = columns.findLast(column => compare(column.onset, mark.onset) <= 0)?.x ?? content + 1;
    return {mark, row: rowOf.get(mark.staff), order: {measure: indexOf.get(mark.measure), onset: mark.onset}, x: compare(mark.onset, measureOf.get(mark.measure).length) < 0 ? x : end - 1};
  }).sort((a, b) => a.x - b.x);

  // Long words near the end of a system start earlier, to stay on the page.
  const fitting = (x, width) => Math.max(0, Math.min(x, system.end - width));
  // Where a moment of this system is, also between two columns.
  const xOf = ({measure, onset}) => {
    const {columns, content, end, length} = measureOf.get(measure);
    if (compare(onset, length) >= 0) return end;
    const next = columns.find(column => compare(column.onset, onset) > 0) ?? {onset: length, x: end};
    const last = columns.findLast(column => compare(column.onset, onset) <= 0) ?? {onset: [0, 1], x: content};
    const time = ([n, d]) => n / d;
    return last.x + (next.x - last.x) * (time(onset) - time(last.onset)) / (time(next.onset) - time(last.onset));
  };
  const hairpins = marks.filter(mark => mark.until && rowOf.has(mark.staff)).map(mark => ({mark, row: rowOf.get(mark.staff),
    from: {measure: indexOf.get(mark.measure), onset: mark.onset}, to: {measure: indexOf.get(mark.until.measure), onset: mark.until.onset}}))
    .filter(({from, to}) => compareOrder(from, system.to) < 0 && compareOrder(to, system.from) > 0);

  // The visible part of a slur, or null. `open` tells on which sides it goes on.
  const partOf = span => {
    const from = orderOf(span.from), to = orderOf(span.to);
    if (!from || !to || compareOrder(from, to) > 0 || compareOrder(from, system.to) > 0 || compareOrder(to, system.from) < 0) return null;
    const a = system.events.get(span.from), b = system.events.get(span.to);
    return {span, a, b, row: from.row};
  };
  const parts = spans.map(partOf).filter(Boolean);

  // Fingering, close to the notes.
  for (const entry of events) {
    const fingered = (entry.plan.heads ?? []).filter(({note}) => note.note?.fingering).sort((a, b) => a.note.position - b.note.position);
    const up = entry.event.forced ? entry.event.forced === "up" : !lowerStaves.has(entry.row);
    for (const {note, x: dx} of up ? fingered : fingered.reverse()) {
      const {fingering} = note.note, half = textWidth(fingering, SIZES.fingering) / 2, {size = 1} = entry.event, x = entry.x + (dx + entry.plan.width / 2) * size;
      const skyline = skylines[entry.row];
      const baseline = up ? skyline.top(x - half - 0.3, x + half + 0.3) - 0.35 : skyline.bottom(x - half - 0.3, x + half + 0.3) + 0.35 + 1.05;
      const item = words(fingering, x, baseline, SIZES.fingering, {anchor: 0.5});
      // Digits are lower than the line of text that holds them.
      const digits = group(item.items, [x - half, baseline - 1.05, half * 2, 1.05], {role: "fingering"});
      add(entry.row, digits);
      (entry.fingers ??= []).push(digits);
    }
  }

  drawTrillLines();

  // Slurs: the shorter ones go inside.
  const inside = (a, b) => (a ? a.x : system.start) - (b ? b.x : system.end);
  const taken = new Map();     // slurs already starting or ending at a note
  for (const {span, a, b, row} of parts.sort((p, q) => inside(q.a, q.b) - inside(p.a, p.b))) {
    const under = events.filter(entry => entry.row === row && !entry.event.size && entry.event.notes.length &&
      entry.event.voice === (a ?? b)?.event.voice && entry.x >= (a?.x ?? system.start) && entry.x <= (b?.x ?? system.end));
    const forced = (a ?? b)?.event.forced;
    // A slur of grace notes goes away from their stems.
    const small = [a, b].find(entry => entry?.event.size)?.event;
    const up = span.side ? span.side === "up" : small ? small.stem === "down" : forced ? forced === "up"
      : under.some(({event}) => event.stem ? event.stem === "down" : event.notes[0].position >= 4);
    const sign = up ? -1 : 1;
    const end = entry => {
      // Between a grace note and its note, the slur ends beside the head.
      if (small && !entry.event.size && entry.event.stem === (up ? "up" : "down"))
        return [up ? entry.x + entry.plan.stemX + 0.3 : entry.x + (entry.plan.shift ?? 0) - 0.15, lineY(entry.event.notes.at(up ? -1 : 0).position) + sign * 0.55];
      const onStem = entry.event.stem === (up ? "up" : "down");
      const key = `${entry.event.id} ${up}`, others = taken.get(key) ?? 0;
      taken.set(key, others + 1);
      return [onStem ? entry.x + entry.plan.stemX * (entry.event.size ?? 1) : centreOf(entry), edgeOf(entry, up) + sign * (0.35 + others * 0.7)];
    };
    const [x1, y1] = a ? end(a) : [system.start + 0.3, null];
    const [x2, y2] = b ? end(b) : [system.end - 0.3, null];
    // A part that goes on to another system ends at the height of its music.
    const level = up ? skylines[row].top(x1, x2) - 0.5 : skylines[row].bottom(x1, x2) + 0.5;
    const {curve, shape} = drawSlur(x1, y1 ?? (y2 === null ? level : y2), x2, y2 ?? (y1 === null ? level : y1), up, skylines[row]);
    slurs[row].push(shifted(group([curve], boxOfAll(shape), {id: span.id, role: "slur"}), span.offset));
    skylines[row].add(...shape.map(piece => shifted(piece, span.offset)));
  }

  // Dynamics, hairpins and expressions share a line below the staff, or above
  // it where there are lyrics.
  rows.forEach((_, row) => {
    const skyline = skylines[row], above = lyricStaves.has(row);
    const signs = [];
    for (const {mark, x, order} of here.filter(item => item.row === row)) {
      if (mark.type === "dynamic") {
        // Centred under the note, but not across the barline before it.
        const [left, , width] = boxOfAll(dynamicSign(mark.text, 0, 0));
        const centre = Math.max(x + HEAD_CENTRE, measureOf.get(mark.measure).start + 0.4 - left);
        signs.push({x1: centre + left, x2: centre + left + width, order, dynamic: true,
          draw: y => marked(dynamicSign(mark.text, centre, y + 0.5), mark.id, "mark", mark.offset)});
      } else if (mark.type === "direction") {
        const width = textWidth(mark.text, SIZES.direction, {italic: true}), left = fitting(x, width);
        signs.push({x1: left, x2: left + width, words: true,
          draw: y => marked([words(mark.text, left, y + 0.6, SIZES.direction, {italic: true})], mark.id, "mark", mark.offset)});
      }
    }
    const dynamics = signs.filter(sign => sign.dynamic).sort((a, b) => a.x1 - b.x1);
    for (const {mark, from, to} of hairpins.filter(item => item.row === row)) {
      const starts = compareOrder(from, system.from) >= 0, ends = compareOrder(to, system.to) <= 0;
      let x1 = starts ? xOf(mark) : system.start + 0.3, x2 = ends ? xOf(mark.until) - 0.3 : system.end - 0.5;
      const first = dynamics.find(({order}) => compareOrder(order, from) === 0);
      if (first) x1 = first.x2 + 0.4;
      // It stops before a dynamic under its last note, or right after it.
      const last = events.filter(entry => entry.row === row && entry.event.notes.length && entry.x < x2).reduce((x, entry) => Math.max(x, entry.x), x1);
      const met = dynamics.find(({order, x2: right}) => compareOrder(order, from) > 0 && compareOrder(order, to) <= 0 && right > last);
      if (met) x2 = Math.min(x2, met.x1 - 0.4);
      // Nothing is left to show of a hairpin that ends as the system begins.
      if (!starts && x2 - x1 < 1.5) continue;
      x2 = Math.max(x2, x1 + 1.5);
      const grows = mark.type === "crescendo";
      // A hairpin cut by a system break stays half open at the cut.
      const wide = grows ? [starts ? 0 : 0.3, ends ? 0.6 : 0.45] : [starts ? 0.6 : 0.45, ends ? 0 : 0.3];
      signs.push({x1, x2, draw: y => marked([1, -1].map(side =>
        line(x1, y + side * wide[0], x2, y + side * wide[1], defaults.hairpinThickness)), mark.id, "mark", mark.offset)});
    }
    // Signs that follow each other closely stand at the same height. One that
    // would cover another waits for the next line; words wait first.
    let waiting = signs.sort((a, b) => Boolean(a.words) - Boolean(b.words) || a.x1 - b.x1);
    while (waiting.length) {
      const level = [], later = [];
      for (const sign of waiting)
        (level.some(other => { const gap = sign.words || other.words ? WORD_GAP : 0.2; return sign.x1 < other.x2 + gap && other.x1 < sign.x2 + gap; }) ? later : level).push(sign);
      level.sort((a, b) => a.x1 - b.x1);
      for (let i = 0; i < level.length;) {
        let end = level[i].x2, j = i + 1;
        while (level[j]?.x1 - end < 2.5) end = level[j++].x2;
        const pad = level[i].words ? WORD_GAP : 0, from = level[i].x1 - pad, to = end + pad;
        const y = above ? skyline.top(from, to) - 0.5 - DYNAMIC_HALF : skyline.bottom(from, to) + 0.6 + DYNAMIC_HALF;
        for (const item of level.slice(i, j).map(sign => sign.draw(y))) add(row, item);
        i = j;
      }
      waiting = later;
    }
  });

  drawLyrics();

  // Chord symbols of a staff stand on one line, tempo marks above them.
  rows.forEach((_, row) => {
    const skyline = skylines[row];
    const chords = here.filter(item => item.row === row && item.mark.type === "chord")
      .map(({mark, x}) => { const content = chordText(mark.text); return {mark, x: fitting(x, textWidth(content, SIZES.chord)), content}; });
    if (chords.length) {
      const baseline = Math.min(...chords.map(({x, content}) => skyline.top(x, x + textWidth(content, SIZES.chord), -0.6))) - 0.7;
      for (const {mark, x, content} of chords) add(row, marked([words(content, x, baseline, SIZES.chord)], mark.id, "mark", mark.offset));
    }
    if (row === 0) drawEndings();
    for (const {mark, x} of here.filter(item => item.row === row && item.mark.type === "tempo")) {
      // At the start of a system it stands over the time signature.
      const {start} = measureOf.get(mark.measure);
      const [, , width] = boxOfAll(tempoSign(mark, 0, 0));
      const left = fitting(start === 0 && mark.onset[0] === 0 ? Math.max(0, system.start - 2.4) : x, width);
      const baseline = skyline.top(left, left + width, -0.6) - 0.9;
      add(row, marked(tempoSign(mark, left, baseline), mark.id, "mark", mark.offset));
    }
  });
  return {out, slurs, skylines};

  // Wavy lines after trills. Notes held by ties share one line.
  function drawTrillLines() {
    const {wiggleTrill: {advance, bbox}, ornamentTrill} = glyphs;
    const middle = item => (item.bbox[1] + item.bbox[3]) / 2;
    rows.forEach((_, row) => [1, 2].forEach(voice => {
      const own = inRow(row).filter(entry => entry.event.voice === voice).sort((a, b) => a.x - b.x);
      for (let i = 0; i < own.length; i++) {
        if (!own[i].event.event.trillLine) continue;
        const first = own[i], sign = first.drawing.items.find(item => item.name === "ornamentTrill");
        const goesOn = ({event}, next) => next?.trillLine && next.notes[0].step === event.event.notes[0].step && next.notes[0].octave === event.event.notes[0].octave && !next.grace && !event.event.after && !next.articulations?.includes("trill");
        while (goesOn(own[i], own[i + 1]?.event.event)) i++;
        const x1 = sign ? sign.x + ornamentTrill.bbox[2] + 0.2 : first.x;
        // It ends before what comes next, and before notes of the other voice at its height.
        const inWay = ({event, drawing: {box: [, top, , height]}}) => event.voice === voice || (sign && top < sign.y + 0.3 && top + height > sign.y - 1.8);
        const x2 = Math.min(...events.filter(entry => entry.row === row && entry.x > own[i].x && inWay(entry)).map(entry => entry.drawing.box[0]),
          system.measures.findLast(measure => measure.start <= own[i].x).end) - 0.3;
        const count = Math.floor((x2 - x1) / advance);
        if (count < 1) continue;
        const y = sign ? sign.y - middle(ornamentTrill) + middle(glyphs.wiggleTrill) : skylines[row].top(x1, x2, 0) - 0.5 + bbox[1];
        const items = Array.from({length: count}, (_, k) => glyph("wiggleTrill", x1 + k * advance, y, 1));
        add(row, group(items, boxOfAll(items), {role: "trill-line"}));
      }
    }));
  }

  // Brackets of the endings, all at one height over the first staff, and how
  // often a repeat is played when it is more than twice.
  function drawEndings() {
    const runs = [];
    system.measures.forEach((measure, i) => {
      const {ending} = measure, x2 = measure.bar;
      if (!ending) return;
      if (i && !ending.starts && runs.length) Object.assign(runs.at(-1), {x2, last: ending});
      else runs.push({x1: i ? measure.start + 0.15 : measure.content, x2, first: ending, last: ending});
    });
    const thickness = defaults.repeatEndingLineThickness;
    if (runs.length) {
      const y = Math.min(...runs.map(({x1, x2}) => skylines[0].top(x1, x2, -0.4))) - ENDING.gap - ENDING.hook;
      for (const {x1, x2, first, last} of runs) {
        const items = [line(x1, y, x2, y, thickness)];
        if (first.starts) items.push(line(x1, y - thickness / 2, x1, y + ENDING.hook, thickness),
          text(first.numbers.map(number => `${number}.`).join(" "), x1 + 0.5, y + 1.5, ENDING.size));
        if (last.stops && last.closed) items.push(line(x2, y - thickness / 2, x2, y + ENDING.hook, thickness));
        add(0, group(items, [x1, y - thickness / 2, x2 - x1, ENDING.hook + thickness], {role: "ending"}));
      }
    }
    for (const {bar, times} of system.measures) {
      if (times < 3) continue;
      const content = `${times}×`, width = textWidth(content, ENDING.size);
      const baseline = skylines[0].top(bar - width, bar + 1, -0.4) - 0.5;
      add(0, {...words(content, bar + 0.9, baseline, ENDING.size, {anchor: 1}), role: "times"});
    }
  }

  function drawLyrics() {
    rows.forEach((_, row) => {
      const skyline = skylines[row];
      const sung = inRow(row).filter(entry => entry.event.event.lyrics?.length);
      const keys = new Set([...sung.flatMap(entry => entry.event.event.lyrics.map(({verse}) => `${entry.event.voice} ${verse}`)),
        ...[...continuing.keys()].filter(key => key.startsWith(`${row} `)).map(key => key.slice(key.indexOf(" ") + 1))]);
      if (!keys.size) return;
      const extent = entry => entry.event.event.lyrics.map(({text: value}) => textWidth(value, SIZES.lyric) / 2);
      // Lines after a syllable need room as far as the next one.
      const lines = [...sung.filter(entry => entry.event.event.lyrics.some(lyric => lyric.extend || lyric.hyphen)).map(syllableCentre),
        ...[...continuing.keys()].some(key => key.startsWith(`${row} `)) ? [system.start] : []]
        .map(x1 => skyline.bottom(x1, Math.min(system.end, ...sung.map(syllableCentre).filter(x => x > x1 + 0.1))) - 1);
      const base = Math.max(4, ...lines, ...sung.map(entry => skyline.bottom(syllableCentre(entry) - Math.max(...extent(entry)), syllableCentre(entry) + Math.max(...extent(entry))))) +
        0.6 + textAscent(SIZES.lyric);
      const items = [];
      for (const key of keys) {
        const [voice, verse] = key.split(" ").map(Number);
        const notes = inRow(row).filter(entry => entry.event.voice === voice).sort((a, b) => a.x - b.x);
        const baseline = base + (verse - 1) * VERSE_STEP;
        const syllables = sung.filter(entry => entry.event.voice === voice).sort((a, b) => a.x - b.x).flatMap(entry =>
          entry.event.event.lyrics.filter(lyric => lyric.verse === verse).map(lyric => ({entry, lyric, half: textWidth(lyric.text, SIZES.lyric) / 2})));
        const connect = (kind, x1, next) => {
          const x2 = next ? syllableCentre(next.entry) - next.half : system.end - 0.3;
          if (kind === "hyphen") {
            // At the start of a system, only where it does not touch the syllable.
            if (x1 < system.start && x2 - x1 < HYPHEN * 2) return;
            const count = Math.max(1, Math.floor((x2 - x1) / 9));
            for (let i = 0; i < count; i++) {
              const middle = x1 + (x2 - x1) * (i + 0.5) / count;
              if (x2 - x1 > HYPHEN * 0.8) items.push(line(middle - HYPHEN / 2, baseline - 0.55, middle + HYPHEN / 2, baseline - 0.55, 0.16));
            }
          } else {
            // The line runs to the last note sung on the syllable.
            const last = notes.findLast(entry => entry.event.notes.length && (!next || entry.x < next.entry.x - 0.01));
            const end = last ? last.x + last.plan.width : x1;
            if (end > x1 + 0.6) items.push(line(x1 + 0.2, baseline, end, baseline, defaults.lyricLineThickness));
          }
        };
        const carried = continuing.get(`${row} ${key}`);
        if (carried) connect(carried, system.start - 0.6, syllables[0]);
        if (syllables.length) continuing.delete(`${row} ${key}`);
        syllables.forEach(({entry, lyric, half}, i) => {
          const centre = syllableCentre(entry);
          items.push({...words(lyric.text, centre, baseline, SIZES.lyric, {anchor: 0.5}), role: "lyric"});
          const kind = lyric.hyphen ? "hyphen" : lyric.extend ? "extend" : null;
          if (!kind) return;
          connect(kind, centre + half, syllables[i + 1]);
          if (!syllables[i + 1]) continuing.set(`${row} ${key}`, kind);
        });
      }
      for (const item of items) add(row, item);
    });
  }
}

export const compareOrder = (a, b) => a.measure - b.measure || compare(a.onset, b.onset);
