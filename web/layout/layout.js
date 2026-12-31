// Turns a valid document into a scene. A pure function: the same document
// always gives the same scene.
import {footerTop, headerBottom, isOnPage, placeText} from "./free-items.js";
import {layoutSystems, roomBetween} from "./music/systems.js";
import {staffList} from "../model/music.js";
import {place, round} from "./scene.js";
import {drawStaves, emptySystem, partNames, systemHeight, systemTops} from "./staves.js";

// Ink that may enter the page margin above and below the staves, in spaces.
// It covers a clef and the first ledger lines.
const OVERHANG = 2.5;
const FOOTER_GAP = 1;     // millimetres over a copyright line
const STAFF_CLEARANCE = 1, SYSTEM_CLEARANCE = 1.5;

const firstTop = (document, number) => {
  const {page, style} = document;
  const header = number === 1 ? headerBottom(document) : null;
  return header === null ? page.margins.top : Math.max(page.margins.top, header + style.headerGap);
};

// Heights in millimetres: tops of the staves from the top of the system.
function measureSystem(system, {staffHeight, staffDistance}, space) {
  const tops = [0];
  for (let i = 1; i < system.reach.length; i++) {
    const needed = (roomBetween(system.outlines[i - 1], system.outlines[i]) + STAFF_CLEARANCE) * space;
    tops.push(tops[i - 1] + staffHeight + Math.max(staffDistance, needed));
  }
  return {...system, tops, height: tops.at(-1) + staffHeight,
    up: system.reach[0].up * space, down: system.reach.at(-1).down * space};
}

// Fills one page at a time, then spreads the systems of every page but the last.
// A page that the user ended early is spread only if it was almost full.
function paginate(document, systems, warnings) {
  const {page, style} = document;
  const space = style.staffHeight / 4, free = OVERHANG * space;
  const pages = [];
  // How far down a system may reach. A little ink may enter the margin, but not a text there.
  const limit = number => Math.min(page.height - page.margins.bottom + free, (footerTop(document, number) ?? Infinity) - FOOTER_GAP);
  let current = null;
  for (const system of systems) {
    let bottom = limit(pages.length);
    const lowest = system.height + Math.max(free, system.down);
    if (current && system.newPage) current.forced = true;
    else if (current) {
      const last = current.at(-1);
      const room = roomBetween(last.system.outlines.at(-1), system.outlines[0], (system.indent - last.system.indent) / space);
      const gap = Math.max(style.systemDistance, (room + SYSTEM_CLEARANCE) * space);
      const y = last.y + last.system.height + gap;
      if (y + lowest <= bottom + 1e-6) {
        current.push({system, y});
        current.spare = Math.max(0, bottom - (y + lowest));
        continue;
      }
    }
    const y = firstTop(document, pages.length + 1) + Math.max(0, system.up - free);
    bottom = limit(pages.length + 1);
    if (y + lowest > bottom + 1e-6) warnings.add("system-too-tall");
    current = [{system, y}];
    current.spare = Math.max(0, bottom - (y + lowest));
    pages.push(current);
  }
  const wide = placed => placed.forced && placed.spare > style.systemDistance * (placed.length - 1);
  const parts = staffList(document).map(({part}) => part.id);
  let usual = {system: style.systemDistance * LAST_AIR, part: 0, staff: 0};
  pages.forEach((placed, i) => {
    const isLast = i === pages.length - 1;
    // The last page, and one that ended early, take the distances of the page before.
    if (isLast || wide(placed)) spread(placed, parts, usual);
    else usual = {...usual, ...spread(placed, parts, {system: Infinity, part: style.staffDistance, staff: style.staffDistance * 0.5})};
    usual.system = Math.min(usual.system, style.systemDistance);
  });
  return pages;
}

// Shares the room left on a page: most of it between the systems, some between
// parts and a little between the staves of one part, each within a limit.
// Returns how much each kind got.
const SHARES = {system: 1, part: 0.6, staff: 0.3};
const LAST_AIR = 0.6;     // of the least distance of systems, added on an only page with room
function spread(placed, parts, most) {
  const gaps = placed.flatMap(({system}, i) => [...i ? [{kind: "system", most: most.system}] : [],
    ...system.tops.slice(1).map((_, row) => parts[row] === parts[row + 1] ? "staff" : "part").map(kind => ({kind, most: most[kind]}))]);
  for (const gap of gaps) gap.extra = 0;
  let spare = placed.spare;
  for (let open = gaps; open.length && spare > 0.01; open = open.filter(gap => gap.extra < gap.most)) {
    const unit = spare / open.reduce((total, gap) => total + SHARES[gap.kind], 0);
    for (const gap of open) {
      const more = Math.min(unit * SHARES[gap.kind], gap.most - gap.extra);
      gap.extra += more;
      spare -= more;
    }
  }
  let moved = 0, next = 0;
  placed.forEach((item, i) => {
    if (i) moved += gaps[next++].extra;
    item.y += moved;
    let inside = 0;
    const tops = item.system.tops.map((top, row) => { if (row) inside += gaps[next++].extra; return top + inside; });
    item.system = {...item.system, tops};
    moved += inside;
  });
  // A page with one system says nothing about the distance of systems.
  return Object.fromEntries(gaps.map(({kind, extra}) => [kind, extra]));
}

function drawMusic(document, {system, y}, margin) {
  const {staffHeight} = document.style;
  const space = staffHeight / 4;
  const tops = system.tops.map(top => y + top);
  const {names, width: indent} = partNames(document, system.first);
  const left = margin + indent;
  const rows = lists => lists.flatMap((items, i) => items.map(item => place(item, space, left, tops[i])));
  return {
    staves: drawStaves(document, tops, left, left + system.width * space,
      system.barlines.map(({x, thickness}) => ({x: left + x * space, thickness: thickness * space})), names),
    music: rows(system.rows),
    annotations: rows(system.above),
    slots: system.slots.map(({row, x, width, content, events, columns, ...slot}) => {
      const at = value => round(left + value * space);
      return {...slot, box: [at(x), round(tops[row]), round(width * space), staffHeight], content: at(content),
        events: events.map(event => ({...event, x: at(event.x)})),
        columns: columns.map(column => ({...column, x: at(column.x)}))};
    }),
  };
}

export function layoutDocument(document) {
  const {page, style} = document;
  const {margins} = page;
  const left = margins.left, right = page.width - margins.right;
  const warnings = new Set();
  let systemsOf, musicPages;
  if (document.measures.length) {
    const music = layoutSystems(document, (right - left) / (style.staffHeight / 4),
      [true, false].map(isFirst => partNames(document, isFirst).width / (style.staffHeight / 4)));
    for (const code of music.warnings) warnings.add(code);
    const placed = paginate(document,
      music.systems.map((system, i) => measureSystem({...system, first: i === 0, indent: partNames(document, i === 0).width}, style, style.staffHeight / 4)), warnings);
    musicPages = placed.length;
    systemsOf = number => (placed[number - 1] ?? []).map(item => drawMusic(document, item, left));
  } else {
    // Without measures the document is manuscript paper, or a white page.
    musicPages = page.blankPages;
    systemsOf = number => {
      if (page.blankStaves === false) return [];
      const tops = systemTops(firstTop(document, number), page.height - margins.bottom,
        systemHeight(document), style.systemDistance);
      if (!tops.length) warnings.add("system-too-tall");
      return tops.map((y, i) => emptySystem(document, y, left, right, number === 1 && i === 0));
    };
  }
  const numbered = document.freeItems.map(item => item.page).filter(Number.isInteger);
  const pages = Array.from({length: Math.max(musicPages, ...numbered)}, (_, i) => {
    const number = i + 1, slots = [];
    const content = Object.fromEntries(document.layers.map(layer => [layer.id, []]));
    for (const item of document.freeItems)
      if (isOnPage(item, number)) content[item.layer].push(placeText(item, page));
    for (const system of systemsOf(number)) {
      for (const id of ["staves", "music", "annotations"]) content[id].push(...(system[id] ?? []));
      slots.push(...(system.slots ?? []));
    }
    return {
      number, width: page.width, height: page.height,
      layers: document.layers.map(({id, visible, export: exported}) =>
        ({id, visible, export: exported, items: content[id]})),
      slots,
    };
  });
  return {pages, musicPages, warnings: [...warnings]};
}
