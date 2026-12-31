// Free items sit on the page, anchored to its margins.
import {group, text} from "./scene.js";
import {LINE_HEIGHT, MM_PER_POINT, textAscent, textWidth} from "./text-metrics.js";

const HEADER_ROLES = new Set(["title", "subtitle", "composer", "lyricist"]);
const ALIGN = {"margin-left": "start", center: "middle", "margin-right": "end"};
const SHIFT = {start: 0, middle: 0.5, end: 1};

export function isOnPage(item, number) {
  return item.page === number || item.page === "all" || (item.page === "all-but-first" && number > 1);
}

export function placeText(item, page) {
  const {width, height, margins} = page;
  const {h, v, dx, dy} = item.anchor;
  const {bold = false, italic = false} = item.font;
  const size = item.font.size * MM_PER_POINT;
  const step = size * LINE_HEIGHT;
  const lines = item.text.split("\n");
  const align = ALIGN[h];
  const left = margins.left, right = width - margins.right;
  const x = {start: left, middle: (left + right) / 2, end: right}[align] + dx;
  const blockHeight = lines.length * step;
  const top = (v === "margin-top" ? margins.top : height - margins.bottom - blockHeight) + dy;
  const blockWidth = Math.max(...lines.map(content => textWidth(content, size, {bold, italic})));
  const items = lines.flatMap((content, i) => content.trim() === "" ? [] :
    [text(content, x, top + i * step + textAscent(size, {bold, italic}), size, {align, bold, italic})]);
  return group(items, [x - blockWidth * SHIFT[align], top, blockWidth, blockHeight],
    {id: item.id, role: item.role});
}

// The lowest point of the title block on page 1, or null without one.
export function headerBottom(document) {
  const bottoms = document.freeItems
    .filter(item => HEADER_ROLES.has(item.role) && item.anchor.v === "margin-top" &&
      isOnPage(item, 1) && item.text.trim() !== "")
    .map(item => {
      const {box: [, y, , height]} = placeText(item, document.page);
      return y + height;
    });
  return bottoms.length ? Math.max(...bottoms) : null;
}

// The highest point of the texts at the foot of a page, or null without any.
export function footerTop(document, page) {
  const tops = document.freeItems
    .filter(item => item.role === "copyright" && item.anchor.v === "margin-bottom" && isOnPage(item, page) && item.text.trim() !== "")
    .map(item => placeText(item, document.page).box[1]);
  return tops.length ? Math.min(...tops) : null;
}
