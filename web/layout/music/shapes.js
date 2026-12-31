// Draws notes, rests, beams and signs around their own origin. Lengths are
// staff spaces, x grows to the right and y down from the top line.
import font from "../../data/music-font.js";
import {glyph, group, line, path, polygon} from "../scene.js";
import {ORNAMENTS} from "../../model/document.js";
import {MIDDLE, STEM} from "./cells.js";
import {stubPointsRight} from "./interpret.js";

const {defaults, glyphs} = font;
const STEM_LENGTH = 3.5;
// Shortest stem inside a beam, by number of beams.
const BEAM_STEM = [0, 3.25, 3.5, 4, 4.75];
const BEAM_STEP = defaults.beamThickness + defaults.beamSpacing;
const STUB = 1.1;
export const CLEF_GLYPHS = {
  G2: ["gClef", 2], F4: ["fClef", 4], C3: ["cClef", 3], C4: ["cClef", 4],
  percussion: ["unpitchedPercussionClef1", 3],
};

export const lineY = position => (8 - position) / 2;
const middleY = lineY(MIDDLE);

export function boxOf(item) {
  if (item.kind === "line") {
    const half = item.width / 2;
    return [Math.min(item.x1, item.x2) - half, Math.min(item.y1, item.y2) - half,
      Math.abs(item.x1 - item.x2) + item.width, Math.abs(item.y1 - item.y2) + item.width];
  }
  if (item.kind === "glyph") {
    const [x0, y0, x1, y1] = glyphs[item.name].bbox;
    return [item.x + x0 * item.space, item.y - y1 * item.space, (x1 - x0) * item.space, (y1 - y0) * item.space];
  }
  if (item.kind === "polygon") {
    const xs = item.points.map(([x]) => x), ys = item.points.map(([, y]) => y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  }
  if (item.kind === "path") {
    // The control points enclose the curve.
    const numbers = item.d.flatMap(([, ...values]) => values);
    const xs = numbers.filter((_, i) => i % 2 === 0), ys = numbers.filter((_, i) => i % 2);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  }
  return item.box;
}
// The single shapes of an item. Texts count as the box that holds them.
export const leaves = item => item.kind !== "group" ? [item]
  : item.items.some(child => child.kind === "text") ? [item] : item.items.flatMap(leaves);
export function boxOfAll(items) {
  const boxes = items.map(boxOf);
  const x = Math.min(...boxes.map(box => box[0])), y = Math.min(...boxes.map(box => box[1]));
  return [x, y, Math.max(...boxes.map(box => box[0] + box[2])) - x, Math.max(...boxes.map(box => box[1] + box[3])) - y];
}

// The head next to the free end of the stem, and the one where it starts.
const nearHead = event => event.stem === "up" ? event.notes.at(-1) : event.notes[0];
const farHead = event => event.stem === "up" ? event.notes[0] : event.notes.at(-1);

function freeStemEnd(event) {
  const y = lineY(nearHead(event).position), {size = 1} = event;
  if (size < 1) return y + (event.stem === "up" ? -1 : 1) * STEM_LENGTH * size;
  const length = STEM_LENGTH + tremoloRoom(event);
  // Stems of notes on ledger lines reach the middle line.
  return event.stem === "up" ? Math.min(y - length, middleY) : Math.max(y + length, middleY);
}
// Strokes on a stem that has flags or beams make it longer.
const tremoloRoom = ({event, flags}) => event?.tremolo ? Math.max(0, (event.tremolo - 2) * 0.75) + (flags ? 0.5 + flags * 0.5 : 0) : 0;

// Signs over or under a note, from the closest to the farthest. The first two
// may stand inside the staff, in a space.
const ARTICULATIONS = {staccato: "articStaccato", tenuto: "articTenuto", accent: "articAccent", marcato: "articMarcato",
  trill: "ornamentTrill", "short-trill": "ornamentShortTrill", mordent: "ornamentMordent", turn: "ornamentTurn", "inverted-turn": "ornamentTurnInverted", fermata: "fermata"};
export const articulationGlyph = (name, up = true) => ORNAMENTS.includes(name) ? ARTICULATIONS[name] : ARTICULATIONS[name] + (up ? "Above" : "Below");
export const ARTICULATION_NAMES = Object.keys(ARTICULATIONS);

const TIE_ROOM = 0.8;
const hasTie = (event, up) => event.notes.length > 0 && Boolean((up ? event.notes.at(-1) : event.notes[0]).tied) &&
  tieGoesUp({event, note: up ? event.notes.at(-1) : event.notes[0]}) === up;

function drawArticulations(event, plan, x, items) {
  const names = ARTICULATION_NAMES.filter(name => event.event?.articulations?.includes(name));
  if (!names.length) return;
  const {notes, stem, forced} = event;
  const centre = x + (plan.shift ?? 0) + plan.width / 2;
  // On the side of the heads, unless two voices need the outside.
  const usual = forced ? forced === "up" : stem ? stem === "down" : !notes.length || notes[0].position >= MIDDLE;
  const start = up => {
    const [, top, , height] = boxOfAll(items.filter(item => !/^(accidental|augmentation)/.test(item.name)));
    return up ? top : top + height;
  };
  const edges = new Map();
  for (const name of names) {
    const up = forced ? usual : usual || name === "marcato" || name === "fermata" || ORNAMENTS.includes(name);
    const sign = up ? -1 : 1;
    const symbol = articulationGlyph(name, up);
    const [left, bottom, right, top] = glyphs[symbol].bbox;
    // A tie on this side starts between the head and the sign.
    let edge = edges.get(up) ?? start(up) + (hasTie(event, up) ? sign * TIE_ROOM : 0), centreY;
    const height = top - bottom;
    if ((name === "staccato" || name === "tenuto") && notes.length) {
      centreY = edge + sign * (0.3 + height / 2);
      // On the staff the sign goes in the middle of a space.
      if (centreY > -0.4 && centreY < 4.4) centreY = up ? Math.ceil(centreY - 0.5) - 0.5 : Math.floor(centreY + 0.5) + 0.5;
    } else centreY = (up ? Math.min(edge, 0) : Math.max(edge, 4)) + sign * (0.35 + height / 2);
    // The glyph origin is on its lower or left edge: centre the box instead.
    items.push(glyph(symbol, centre - (left + right) / 2, centreY + (top + bottom) / 2, 1));
    edges.set(up, centreY + sign * height / 2);
  }
}

// The strokes stand between the near head and what the free end of the stem holds.
function tremoloSign(event, plan, stemX, end) {
  const {tremolo} = event.event, sign = event.stem === "up" ? 1 : -1;
  const taken = event.beam ? event.flags * BEAM_STEP : event.flags ? 1.6 + event.flags * 0.5 : 0;
  const near = lineY(nearHead(event).position) - sign * 0.6, free = end + sign * taken;
  return glyph(`tremolo${tremolo}`, stemX, (near + free) / 2, 1);
}

function drawEvent(event, plan, x, stemEnd) {
  const items = [];
  if (!event.notes.length) {
    // Whole rests hang from the line above their position.
    const y = lineY(plan.position + (plan.name === "restWhole" ? 2 : 0));
    items.push(glyph(plan.name, x, y, 1), ...plan.dots.map(dx => glyph("augmentationDot", x + dx, lineY(plan.position + 1), 1)));
    drawArticulations(event, plan, x, items);
    return group(items, boxOfAll(items), {id: event.id, role: "rest"});
  }
  const {size = 1} = event, reach = defaults.legerLineExtension * size;
  const lowest = event.notes[0].position, highest = event.notes.at(-1).position;
  const ledger = position => {
    const at = plan.heads.filter(({note}) => position < 0 ? note.position <= position : note.position >= position).map(head => head.x * size);
    items.push(line(x + Math.min(...at) - reach, lineY(position), x + Math.max(...at) + plan.width * size + reach, lineY(position),
      defaults.legerLineThickness));
  };
  for (let position = -2; position >= lowest; position -= 2) ledger(position);
  for (let position = 10; position <= highest; position += 2) ledger(position);
  if (event.stem) {
    const {anchors} = glyphs[plan.name];
    const start = lineY(farHead(event).position) - (event.stem === "up" ? anchors.stemUpSE[1] : anchors.stemDownNW[1]) * size;
    const stemX = x + plan.stemX * size;
    let end = stemEnd ?? freeStemEnd(event);
    if (event.slash) {
      const sign = event.stem === "up" ? 1 : -1;
      items.push(line(stemX - 0.6, end + sign * 1.75, stemX + 0.8, end + sign * 0.55, STEM));
    }
    if (event.event?.tremolo) items.push(tremoloSign(event, plan, stemX, end));
    if (plan.flag) {
      const {anchors: flagAnchors} = glyphs[plan.flag];
      items.push(glyph(plan.flag, stemX - STEM / 2 * size, end, size));
      end -= (flagAnchors.stemUpNW ?? flagAnchors.stemDownSW)[1] * size;
    }
    items.push(line(stemX, start, stemX, end, STEM * size));
  } else if (event.event?.tremolo) items.push(glyph(`tremolo${event.event.tremolo}`, x + (plan.shift + plan.width / 2) * size, lineY(highest) - 1.6 - (event.event.tremolo - 1) * 0.35, size));
  for (const {note, x: dx} of plan.heads) items.push(glyph(plan.name, x + dx * size, lineY(note.position), size, {id: note.id}));
  for (const {note, x: dx} of plan.accidentals) items.push(glyph(note.accidental, x + dx * size, lineY(note.position), size));
  for (const row of plan.dotRows) for (const dx of plan.dots) items.push(glyph("augmentationDot", x + dx * size, lineY(row), size));
  drawArticulations(event, plan, x, items);
  return group(items, boxOfAll(items), {id: event.id, role: "note"});
}

// A rest of several measures: a thick bar and their number over the staff.
export function drawLongRest(count, x1, x2) {
  const {hBarThickness} = defaults, names = [...String(count)].map(digit => `timeSig${digit}`);
  let x = (x1 + x2 - names.reduce((total, name) => total + glyphs[name].advance, 0)) / 2;
  const items = [line(x1, middleY, x2, middleY, hBarThickness), ...[x1, x2].map(at => line(at, middleY - 1, at, middleY + 1, 0.2))];
  for (const name of names) { items.push(glyph(name, x, -1.6, 1)); x += glyphs[name].advance; }
  return group(items, boxOfAll(items), {role: "long-rest"});
}

// The beam line of a group: y at the first stem and slope.
function beamLine(members) {
  const {size = 1} = members[0].event;
  const up = members[0].event.stem === "up";
  const sign = up ? 1 : -1;   // from here on, "above" is towards the beam
  const ys = members.map(({event}) => sign * lineY(nearHead(event).position));
  const xs = members.map(member => member.stem);
  const width = xs.at(-1) - xs[0];
  const rise = ys.at(-1) - ys[0];
  const outer = Math.min(ys[0], ys.at(-1));
  let slant = 0;
  // An inner note nearer to the beam than both ends makes it flat.
  if (rise !== 0 && !ys.slice(1, -1).some(y => y <= outer))
    slant = Math.sign(rise) * Math.min([0.25, 0.5, 0.75, 1, 1, 1, 1.25][Math.min(Math.abs(rise) * 2, 7) - 1], width * 0.2);
  const slope = width ? slant / width : 0;
  const start = Math.min(...members.map(({event}, i) =>
    Math.min(ys[i] - (BEAM_STEM[Math.min(event.flags, 4)] + tremoloRoom(event)) * size, size < 1 ? Infinity : sign * middleY) - slope * (xs[i] - xs[0])));
  // Quarter spaces keep beams clear of thin slivers between staff lines.
  return {y: sign * Math.floor(start * 4) / 4, slope: sign * slope, x: xs[0], sign};
}

function drawBeams(members, {y, slope, x: from, sign}) {
  const items = [], {size = 1} = members[0].event, half = STEM / 2 * size;
  const at = x => y + slope * (x - from);
  const bar = (level, x1, x2) => {
    const offset = sign * level * BEAM_STEP * size, depth = sign * defaults.beamThickness * size;
    items.push(polygon([[x1, at(x1) + offset], [x2, at(x2) + offset],
      [x2, at(x2) + offset + depth], [x1, at(x1) + offset + depth]], {role: "beam"}));
  };
  const most = Math.max(...members.map(({event}) => event.flags));
  for (let level = 0; level < most; level++)
    for (let i = 0; i < members.length; i++) {
      if (members[i].event.flags <= level) continue;
      let last = i;
      while (members[last + 1]?.event.flags > level) last++;
      const {stem, event} = members[i];
      if (last > i) bar(level, stem - half, members[last].stem + half);
      else if (stubPointsRight(event)) bar(level, stem - half, stem + STUB * size);
      else bar(level, stem - STUB * size, stem + half);
      i = last;
    }
  return items;
}

// Draws the events of one staff in one measure. `placed` holds {event, plan, x}.
export function drawEvents(placed) {
  const items = [], done = new Set();
  const byEvent = new Map(placed.map(item => [item.event, item]));
  for (const {event, plan, x} of placed) {
    if (plan.omitted) continue;
    if (!event.beam) items.push(drawEvent(event, plan, x));
    else if (!done.has(event.beam)) {
      done.add(event.beam);
      const members = event.beam.map(member => {
        const item = byEvent.get(member);
        return {...item, stem: item.x + item.plan.stemX * (member.size ?? 1)};
      });
      const beam = beamLine(members);
      for (const member of members)
        items.push(drawEvent(member.event, member.plan, member.x, beam.y + beam.slope * (member.stem - beam.x)));
      items.push(...drawBeams(members, beam));
    }
  }
  return items;
}

// Ties of two voices go outwards. Otherwise they bow away from the stem or, in
// chords, away from the middle.
export function tieGoesUp({event, note}) {
  if (event.forced) return event.forced === "up";
  const index = event.notes.indexOf(note), {length} = event.notes;
  const side = index * 2 + 1 - length;
  if (side) return side > 0;
  return event.stem ? event.stem === "down" : note.position >= MIDDLE;
}

// A thin crescent between two points at the same height.
export function drawTie(x1, x2, y, up, extra) {
  const {tieEndpointThickness: thin, tieMidpointThickness: thick} = defaults;
  const sign = up ? -1 : 1, width = x2 - x1;
  const height = Math.min(1.3, 0.35 + width * 0.09);
  const shoulder = Math.min(width * 0.3, 2);
  // The middle of a Bézier curve reaches three quarters of its control height.
  const curve = depth => y + sign * depth / 0.75;
  return path([
    ["M", x1, y], ["C", x1 + shoulder, curve(height + thick / 2), x2 - shoulder, curve(height + thick / 2), x2, y],
    ["L", x2, y + sign * -thin / 2],
    ["C", x2 - shoulder, curve(height - thick / 2), x1 + shoulder, curve(height - thick / 2), x1, y + sign * -thin / 2],
    ["Z"]], {role: "tie", ...extra});
}

// Numbers and brackets of the tuplets of one voice in one measure.
export function drawTuplets(placed, drawn) {
  const boxes = new Map(drawn.filter(item => item.kind === "group").map(item => [item.id, item.box]));
  const items = [];
  for (let i = 0; i < placed.length;) {
    const {tuplet, event} = placed[i].event;
    let end = i + 1;
    while (tuplet && placed[end]?.event.tuplet === tuplet) end++;
    const members = placed.slice(i, end);
    i = end;
    if (!tuplet || members.every(({event: {id}}) => !boxes.has(id))) continue;
    const {count, ratio} = event;
    const {beam} = members[0].event;
    const beamed = beam?.length === members.length && members.every(({event}) => event.beam === beam);
    const stems = members.map(({event}) => event.stem);
    const {forced} = members[0].event;
    const up = forced ? forced === "up" : stems.filter(stem => stem === "down").length <= stems.filter(stem => stem === "up").length;
    const edges = members.map(({event}) => boxes.get(event.id)).filter(Boolean).map(([, y, , h]) => up ? y : y + h);
    // Over a slanting beam the number follows the middle of the beam.
    const edge = beamed ? (edges[0] + edges.at(-1)) / 2 : up ? Math.min(...edges) : Math.max(...edges);
    const names = [...String(count ?? ratio[1])].map(digit => `tuplet${digit}`);
    const width = names.reduce((total, name) => total + glyphs[name].advance, 0);
    const baseline = up ? Math.min(edge, 0) - 0.4 : Math.max(edge, 4) + 1.9;
    const left = members[0].x - 0.1, last = members.at(-1), right = last.x + (last.plan.width ?? last.plan.right) + 0.1;
    const middle = (left + right) / 2;
    const marks = [];
    let x = middle - width / 2;
    for (const name of names) { marks.push(glyph(name, x, baseline, 1)); x += glyphs[name].advance; }
    if (!beamed) {
      const y = baseline - 0.75, hook = up ? 0.7 : -0.7, thickness = defaults.tupletBracketThickness;
      const gap = width / 2 + 0.35;
      for (const [outer, inner] of [[left, middle - gap], [right, middle + gap]])
        marks.push(line(outer, y + hook, outer, y - thickness / 2 * Math.sign(hook), thickness), line(outer, y, inner, y, thickness));
    }
    items.push(group(marks, boxOfAll(marks), {role: "tuplet"}));
  }
  return items;
}

export const SMALL_CLEF = 0.8;      // a clef that changes inside the music
export const drawClef = (clef, x, size = 1) => {
  const [name, staffLine] = CLEF_GLYPHS[clef];
  return {items: [glyph(name, x, 5 - staffLine, size, {role: "clef"})], width: glyphs[name].bbox[2] * size};
};

// Staff positions of key signatures in treble clef, and the shift of others.
const KEY_SHARPS = [8, 5, 9, 6, 3, 7, 4], KEY_FLATS = [4, 7, 3, 6, 2, 5, 1];
const TENOR_SHARPS = [2, 6, 3, 7, 4, 8, 5];
const KEY_SHIFT = {G2: 0, F4: -2, C3: -1, C4: 1};

export function drawKey(key, previousKey, clef, x) {
  // A change to C major or A minor cancels the old signs with naturals.
  const cancel = key === 0;
  const count = cancel ? previousKey : key;
  if (!count || !(clef in KEY_SHIFT)) return {items: [], width: 0};
  const name = cancel ? "accidentalNatural" : count > 0 ? "accidentalSharp" : "accidentalFlat";
  const positions = count > 0 ? (clef === "C4" ? TENOR_SHARPS : KEY_SHARPS.map(p => p + KEY_SHIFT[clef]))
    : KEY_FLATS.map(p => p + KEY_SHIFT[clef]);
  const step = glyphs[name].bbox[2] + 0.05;
  const items = positions.slice(0, Math.abs(count)).map((position, i) =>
    glyph(name, x + i * step, lineY(position), 1, {role: "key"}));
  return {items, width: items.length * step};
}

export function drawTime([beats, unit], x) {
  const rows = [[beats, 6], [unit, 2]].map(([value, position]) => {
    const names = [...String(value)].map(digit => `timeSig${digit}`);
    return {names, position, width: names.reduce((total, name) => total + glyphs[name].advance, 0)};
  });
  const width = Math.max(...rows.map(row => row.width));
  const items = rows.flatMap(row => {
    let at = x + (width - row.width) / 2;
    return row.names.map(name => {
      const item = glyph(name, at, lineY(row.position), 1, {role: "time"});
      at += glyphs[name].advance;
      return item;
    });
  });
  return {items, width};
}
