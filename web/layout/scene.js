// The scene is plain data: what to draw and where, in millimetres, with the
// origin at the top left of the page. Renderers need nothing else.
//
//   scene: {pages: [{number, width, height, layers: [{id, visible, export, items}], slots}], warnings}
//
// Slots tell the editor where each measure of each staff is; renderers skip them.
//
// Every primitive may carry `id` (the document element it comes from) and
// `role` (which part of that element it draws).

// A tenth of a micrometre: finer than any output, coarse enough to hide
// floating-point noise and keep scenes comparable between runs.
export const round = value => {
  const rounded = Math.round(value * 1e4) / 1e4;
  return Object.is(rounded, -0) ? 0 : rounded;
};

export const line = (x1, y1, x2, y2, width, extra = {}) => ({
  kind: "line", x1: round(x1), y1: round(y1), x2: round(x2), y2: round(y2), width: round(width), ...extra});

export const polygon = (points, extra = {}) => ({
  kind: "polygon", points: points.map(([x, y]) => [round(x), round(y)]), ...extra});

// A filled outline: `d` lists ["M", x, y], ["L", x, y], ["C", six numbers] and ["Z"].
export const path = (d, extra = {}) => ({
  kind: "path", d: d.map(([command, ...numbers]) => [command, ...numbers.map(round)]), ...extra});

// `space` is the size of one staff space; the origin is the SMuFL origin.
export const glyph = (name, x, y, space, extra = {}) => ({
  kind: "glyph", name, x: round(x), y: round(y), space: round(space), ...extra});

// `y` is the baseline and `size` the em size. `align` is start, middle or end.
export const text = (content, x, y, size, {align = "start", bold = false, italic = false, ...extra} = {}) => ({
  kind: "text", content, x: round(x), y: round(y), size: round(size), align, bold, italic, ...extra});

// Scales an item by `scale` and then moves it by (dx, dy).
export function place(item, scale, dx, dy) {
  const x = value => value * scale + dx, y = value => value * scale + dy;
  const {kind, ...rest} = item;
  if (kind === "line") {
    const {x1, y1, x2, y2, width, ...extra} = rest;
    return line(x(x1), y(y1), x(x2), y(y2), width * scale, extra);
  }
  if (kind === "polygon") return polygon(rest.points.map(point => [x(point[0]), y(point[1])]), without(rest, "points"));
  if (kind === "path") return path(rest.d.map(([command, ...numbers]) =>
    [command, ...numbers.map((value, i) => i % 2 ? y(value) : x(value))]), without(rest, "d"));
  if (kind === "glyph") return {...item, x: round(x(item.x)), y: round(y(item.y)), space: round(item.space * scale)};
  if (kind === "text") return {...item, x: round(x(item.x)), y: round(y(item.y)), size: round(item.size * scale)};
  const [left, top, width, height] = item.box;
  return {...item, items: item.items.map(child => place(child, scale, dx, dy)),
    box: [x(left), y(top), width * scale, height * scale].map(round)};
}
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));

// `box` is [x, y, width, height]: the area that selects the group.
export const group = (items, box, extra = {}) => ({
  kind: "group", items, box: box.map(round), ...extra});
