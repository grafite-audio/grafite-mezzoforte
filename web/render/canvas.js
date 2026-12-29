// Draws a scene page on a 2D canvas, for PNG export.
import font from "../data/music-font.js";
import textFont from "../data/text-font.js";

const ALIGN = {start: "left", middle: "center", end: "right"};

export const fontString = ({bold, italic}, size) =>
  `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px '${textFont.family}', serif`;

const DRAW = {
  line(context, item) {
    context.lineWidth = item.width;
    context.beginPath();
    context.moveTo(item.x1, item.y1);
    context.lineTo(item.x2, item.y2);
    context.stroke();
  },
  glyph(context, item) {
    const scale = item.space / font.unitsPerSpace;
    context.save();
    context.translate(item.x, item.y);
    context.scale(scale, scale);
    context.fill(new Path2D(font.glyphs[item.name].path));
    context.restore();
  },
  polygon(context, item) {
    context.beginPath();
    for (const [x, y] of item.points) context.lineTo(x, y);
    context.fill();
  },
  path(context, item) {
    context.fill(new Path2D(item.d.map(([command, ...numbers]) => command + numbers.join(" ")).join("")));
  },
  text(context, item) {
    // Browsers may round tiny font sizes, so text is set large and scaled down.
    const scale = item.size / 100;
    context.save();
    context.translate(item.x, item.y);
    context.scale(scale, scale);
    context.font = fontString(item, 100);
    context.textAlign = ALIGN[item.align];
    context.fillText(item.content, 0, 0);
    context.restore();
  },
  group(context, item) { for (const child of item.items) DRAW[child.kind](context, child); },
};

// The canvas must already have its final size, in pixels.
export function drawPage(context, page, pixelsPerMm) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
  context.setTransform(pixelsPerMm, 0, 0, pixelsPerMm, 0, 0);
  context.fillStyle = context.strokeStyle = "#000";
  for (const layer of page.layers)
    if (layer.export) for (const item of layer.items) DRAW[item.kind](context, item);
}
