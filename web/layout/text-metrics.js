// Text measures from the font file, so that layout does not depend on a
// browser. Kerning is not included: renderers align text on its anchor, and
// these widths only size selection boxes and reserve space.
import font from "../data/text-font.js";

export const MM_PER_POINT = 25.4 / 72;
export const LINE_HEIGHT = 1.2;

const styleOf = ({bold = false, italic = false}) =>
  font.styles[bold ? (italic ? "boldItalic" : "bold") : (italic ? "italic" : "regular")];

export function textWidth(content, size, style = {}) {
  const {advances, fallback} = styleOf(style);
  let units = 0;
  for (const character of content) units += advances[character] ?? fallback;
  return units * size / font.unitsPerEm;
}

export const textAscent = (size, style = {}) => styleOf(style).ascent * size / font.unitsPerEm;
