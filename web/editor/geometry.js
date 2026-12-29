// Selection and dragging in page millimetres. Boxes are [x, y, width, height].
import {boxOf} from "../layout/music/shapes.js";
import {bezier} from "../layout/music/marks.js";

const contains = ([x, y, w, h], px, py, slack) =>
  px >= x - slack && px <= x + w + slack && py >= y - slack && py <= y + h + slack;
const intersects = ([ax, ay, aw, ah], [bx, by, bw, bh]) =>
  ax <= bx + bw && bx <= ax + aw && ay <= by + bh && by <= ay + ah;

// Selectable items of a scene page, from the bottom to the top.
export const itemsOn = (page, allowed) =>
  page.layers.flatMap(layer => layer.items).filter(item => item.kind === "group" && allowed.has(item.id));

// The heads of a chord, which can be selected one by one.
const headsOf = item => item.role === "note" ? item.items.filter(child => child.id) : [];

// Slurs span many notes: only a point near the curve touches them.
function onCurve({items: [{d: [[, x1, y1], [, xa, ya, xb, yb, x2, y2]]}]}, x, y, reach) {
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    if (Math.hypot(bezier([x1, xa, xb, x2], t) - x, bezier([y1, ya, yb, y2], t) - y) <= reach) return true;
  }
  return false;
}
const touches = (item, x, y, slack) => contains(item.box, x, y, slack) &&
  (item.role !== "slur" || onCurve(item, x, y, Math.max(slack, 0.6)));

// The topmost item under a point: a text, a sign, an event or a note of a chord.
export function hitTest(page, x, y, allowed, slack = 0) {
  const item = itemsOn(page, allowed).findLast(item => touches(item, x, y, slack));
  if (!item) return null;
  const heads = headsOf(item);
  const head = heads.length > 1 && heads.find(child => contains(boxOf(child), x, y, 0));
  return (head || item).id;
}

// Boxes of the selected items of a page, single notes included.
export function selectedOn(page, ids) {
  return page.layers.flatMap(layer => layer.items).filter(item => item.kind === "group").flatMap(item =>
    ids.has(item.id) ? [{id: item.id, box: item.box}]
      : headsOf(item).filter(head => ids.has(head.id)).map(head => ({id: head.id, box: boxOf(head)})));
}

export const idsInside = (page, box, allowed) =>
  itemsOn(page, allowed).filter(item => intersects(item.box, box)).map(item => item.id);

// The measure and staff under a point. Points between staves belong to the
// nearest one, up to `reach` away.
export function slotAt(page, x, y, reach = 12) {
  let best = null, least = reach;
  for (const slot of page.slots) {
    const [left, top, width, height] = slot.box;
    if (x < left || x > left + width) continue;
    const distance = Math.max(top - y, y - top - height, 0);
    if (distance <= least) { best = slot; least = distance; }
  }
  return best;
}

// The staff position (0 on the bottom line) nearest to a height in a slot.
export const positionAt = ({box: [, top, , height]}, y) =>
  Math.min(18, Math.max(-10, Math.round((top + height - y) / (height / 8))));

export const boxBetween = (ax, ay, bx, by) =>
  [Math.min(ax, bx), Math.min(ay, by), Math.abs(ax - bx), Math.abs(ay - by)];

export function union(boxes) {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map(box => box[0])), y = Math.min(...boxes.map(box => box[1]));
  return [x, y, Math.max(...boxes.map(box => box[0] + box[2])) - x,
    Math.max(...boxes.map(box => box[1] + box[3])) - y];
}

function closest(edges, targets, tolerance) {
  let best = null;
  for (const edge of edges)
    for (const target of targets) {
      const shift = target - edge;
      if (Math.abs(shift) <= tolerance && (!best || Math.abs(shift) < Math.abs(best.shift))) best = {shift, target};
    }
  return best;
}

// Adjusts a move so that an edge or the centre of the box meets a margin or
// the centre between margins. Returns the lines to show.
export function snap([x, y, w, h], {width, height, margins}, dx, dy, tolerance) {
  const left = margins.left, right = width - margins.right;
  const top = margins.top, bottom = height - margins.bottom;
  const across = closest([x + dx, x + dx + w / 2, x + dx + w], [left, (left + right) / 2, right], tolerance);
  const down = closest([y + dy, y + dy + h / 2, y + dy + h], [top, (top + bottom) / 2, bottom], tolerance);
  return {dx: dx + (across?.shift ?? 0), dy: dy + (down?.shift ?? 0),
    guides: {x: across?.target ?? null, y: down?.target ?? null}};
}

// Limits a move so that part of the box stays on the page, within reach.
export function keepOnPage([x, y, w, h], {width, height}, dx, dy, reach = 5) {
  const limit = (start, size, extent, delta) => {
    const kept = Math.min(reach, size);
    return Math.min(Math.max(start + delta, kept - size), extent - kept) - start;
  };
  return {dx: limit(x, w, width, dx), dy: limit(y, h, height, dy)};
}
