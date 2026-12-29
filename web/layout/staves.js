// Staff geometry: how empty systems fill a page, and the lines that
// hold every system together.
import font from "../data/music-font.js";
import {drawClef} from "./music/shapes.js";
import {glyph, group, line, place, text} from "./scene.js";
import {textWidth} from "./text-metrics.js";

const BRACE_GAP = 0.5;   // staff spaces between the brace and the system
const BRACKET_GAP = 0.6, BRACKET_AFTER_BRACE = 1.8;
const NAME_ROOM = 3.5;     // staff spaces for brace and bracket, beside a name

export function systemHeight(document) {
  const {staffHeight, staffDistance} = document.style;
  const count = document.parts.reduce((total, part) => total + part.staves.length, 0);
  return count * staffHeight + (count - 1) * staffDistance;
}

// Tops of the systems between two heights: as many as fit at the minimum
// distance, then spread so that the last one ends at the bottom.
export function systemTops(top, bottom, height, distance) {
  const available = bottom - top;
  if (available < height) return [];
  const count = 1 + Math.floor((available - height) / (height + distance) + 1e-9);
  const step = count > 1 ? (available - height) / (count - 1) : 0;
  return Array.from({length: count}, (_, i) => top + i * step);
}

// Names of the parts beside a system, and the width they need in millimetres.
const NAME_SIZE = 2.2;     // staff spaces
export function partNames(document, isFirst) {
  const mode = document.style.partNames ?? "none";
  if (mode === "none" || (mode === "first" && !isFirst)) return {names: [], width: 0};
  const space = document.style.staffHeight / 4;
  const names = document.parts.map(part => isFirst ? part.name : part.shortName || part.name);
  const longest = Math.max(...names.map(name => textWidth(name, NAME_SIZE * space)));
  return longest ? {names, width: longest + NAME_ROOM * space} : {names: [], width: 0};
}

// Staff lines, braces and barlines of one system. `tops` holds the top of
// each staff; `barlines` are {x, thickness} in millimetres.
export function drawStaves(document, tops, left, right, barlines = [], names = []) {
  const {staffHeight} = document.style;
  const space = staffHeight / 4;
  const {staffLineThickness, thinBarlineThickness} = font.defaults;
  const items = [];
  const extents = [];      // top and bottom of each part
  let row = 0;
  for (const part of document.parts) {
    const partTop = tops[row];
    for (const staff of part.staves) {
      const y = tops[row++];
      const lines = Array.from({length: 5}, (_, i) =>
        line(left, y + i * space, right, y + i * space, staffLineThickness * space));
      items.push(group(lines, [left, y, right - left, staffHeight], {id: staff.id, role: "staff"}));
    }
    const partBottom = tops[row - 1] + staffHeight;
    if (part.staves.length > 1) {
      // The brace grows with the part, as SMuFL recommends for this glyph.
      const [, y0, x1, y1] = font.glyphs.brace.bbox;
      const scale = (partBottom - partTop) / (y1 - y0);
      items.push(glyph("brace", left - BRACE_GAP * space - x1 * scale, partBottom + y0 * scale, scale,
        {id: part.id, role: "brace"}));
    }
    extents.push([partTop, partBottom]);
  }
  // Barlines join the staves of a part, and the parts of some groups.
  const groups = (document.groups ?? []).map(({from, to, ...group}) => {
    const [first, last] = [from, to].map(id => document.parts.findIndex(part => part.id === id));
    return {...group, first, last};
  });
  for (let i = 0; i < extents.length; i++) {
    const first = i;
    for (let joined; (joined = groups.find(group => group.barlines && group.first <= i && group.last > i));) i = joined.last;
    for (const {x, thickness} of barlines) items.push(line(x, extents[first][0], x, extents[i][1], thickness, {role: "barline"}));
  }
  for (const {id, first, last} of groups) {
    const braced = document.parts.slice(first, last + 1).some(part => part.staves.length > 1);
    const {bracketThickness: thickness} = font.defaults;
    const x = left - (BRACKET_GAP + thickness + (braced ? BRACKET_AFTER_BRACE : 0)) * space;
    const top = extents[first][0] - 0.25 * space, bottom = extents[last][1] + 0.25 * space;
    items.push(line(x + thickness * space / 2, top, x + thickness * space / 2, bottom, thickness * space, {id, role: "bracket"}),
      glyph("bracketTop", x, top, space), glyph("bracketBottom", x, bottom, space));
  }
  names.forEach((name, i) => {
    if (!name) return;
    const size = NAME_SIZE * space, end = left - (NAME_ROOM - 0.5) * space, middle = (extents[i][0] + extents[i][1]) / 2;
    const width = textWidth(name, size);
    items.push(group([text(name, end, middle + size * 0.3, size, {align: "end"})], [end - width, middle - size * 0.6, width, size * 1.2],
      {id: document.parts[i].id, role: "part-name"}));
  });
  if (tops.length > 1) {
    const width = thinBarlineThickness * space;
    items.push(line(left + width / 2, tops[0], left + width / 2, tops.at(-1) + staffHeight, width, {role: "system-start"}));
  }
  return items;
}

export function emptySystem(document, top, left, right, isFirst = true) {
  const {staffHeight, staffDistance} = document.style;
  const space = staffHeight / 4;
  const staves = document.parts.flatMap(part => part.staves);
  const {names, width} = partNames(document, isFirst);
  left += width;
  const tops = staves.map((_, i) => top + i * (staffHeight + staffDistance));
  return {
    staves: drawStaves(document, tops, left, right, [], names),
    music: staves.flatMap((staff, i) => drawClef(staff.clef, 1).items.map(item =>
      ({...place(item, space, left, tops[i]), id: staff.id}))),
  };
}
