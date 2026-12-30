// Turns a valid document into a scene. A pure function: the same document
// always gives the same scene.
import {headerBottom, isOnPage, placeText} from "./free-items.js";
import {layoutSystems} from "./music/systems.js";
import {place, round} from "./scene.js";
import {drawStaves, emptySystem, partNames, systemHeight, systemTops} from "./staves.js";

// Ink that may enter the page margin above and below the staves, in spaces.
// It covers a clef and the first ledger lines.
const OVERHANG = 2.5;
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
    const needed = (system.reach[i - 1].down + system.reach[i].up + STAFF_CLEARANCE) * space;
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
  const bottom = page.height - page.margins.bottom;
  const pages = [];
  let current = null;
  for (const system of systems) {
    const lowest = system.height + Math.max(0, system.down - free);
    if (current && system.newPage) current.forced = true;
    else if (current) {
      const last = current.at(-1);
      const gap = Math.max(style.systemDistance, last.system.down + system.up + SYSTEM_CLEARANCE * space);
      const y = last.y + last.system.height + gap;
      if (y + lowest <= bottom + 1e-6) {
        current.push({system, y});
        current.spare = Math.max(0, bottom - (y + lowest));
        continue;
      }
    }
    const y = firstTop(document, pages.length + 1) + Math.max(0, system.up - free);
    if (y + lowest > bottom + 1e-6) warnings.add("system-too-tall");
    current = [{system, y}];
    current.spare = Math.max(0, bottom - (y + lowest));
    pages.push(current);
  }
  const wide = placed => placed.forced && placed.spare > style.systemDistance * (placed.length - 1);
  for (const placed of pages.slice(0, -1).filter(placed => !wide(placed)))
    placed.forEach((item, i) => { if (i) item.y += placed.spare * i / (placed.length - 1); });
  return pages;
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
      music.systems.map((system, i) => measureSystem({...system, first: i === 0}, style, style.staffHeight / 4)), warnings);
    musicPages = placed.length;
    systemsOf = number => (placed[number - 1] ?? []).map(item => drawMusic(document, item, left));
  } else {
    // Without measures the document is manuscript paper.
    musicPages = page.blankPages;
    systemsOf = number => {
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
