// Draws a scene page as SVG. The page becomes a small tree first, so the same
// code produces markup (tests, SVG files) and live elements (the editor).
// Only presentation attributes are used: the content security policy blocks
// style attributes.
import font from "../data/music-font.js";
import textFont from "../data/text-font.js";
import {styleName} from "./pdf.js";

const NAMESPACE = "http://www.w3.org/2000/svg";
const node = (tag, attributes, children = []) => ({tag, attributes, children});
const number = value => String(Math.round(value * 1e6) / 1e6);

const DRAW = {
  line: item => node("line", {
    x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2, stroke: "#000", "stroke-width": item.width}),
  glyph: item => {
    const scale = number(item.space / font.unitsPerSpace);
    return node("path", {
      d: font.glyphs[item.name].path, transform: `translate(${item.x} ${item.y}) scale(${scale})`});
  },
  polygon: item => node("polygon", {points: item.points.map(point => point.join(",")).join(" ")}),
  path: item => node("path", {d: item.d.map(([command, ...numbers]) => command + numbers.join(" ")).join("")}),
  text: item => node("text", {
    x: item.x, y: item.y, "font-family": `'${textFont.family}', serif`, "font-size": item.size,
    "text-anchor": item.align,
    ...(item.bold && {"font-weight": "bold"}), ...(item.italic && {"font-style": "italic"}),
  }, [item.content]),
  group: (item, marked) => node("g", {}, item.items.map(child => draw(child, marked))),
};

export function draw(item, marked) {
  const result = DRAW[item.kind](item, marked);
  if (marked && item.id) result.attributes["data-id"] = item.id;
  return result;
}

// purpose "screen" follows layer visibility and marks elements with their id;
// purpose "export" follows the export switch and adds nothing.
export function pageToTree(page, {purpose = "screen"} = {}) {
  const screen = purpose === "screen";
  const layers = page.layers.filter(layer => screen ? layer.visible : layer.export);
  return node("svg", {
    xmlns: NAMESPACE, viewBox: `0 0 ${page.width} ${page.height}`,
    width: `${page.width}mm`, height: `${page.height}mm`,
  }, layers.map(layer => node("g", {"data-layer": layer.id},
    layer.items.map(item => draw(item, screen)))));
}

const escape = value => String(value).replace(/[&<>"]/g,
  character => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[character]);

export function treeToMarkup(tree) {
  if (typeof tree === "string") return escape(tree);
  const attributes = Object.entries(tree.attributes).map(([key, value]) => ` ${key}="${escape(value)}"`).join("");
  return tree.children.length
    ? `<${tree.tag}${attributes}>${tree.children.map(treeToMarkup).join("")}</${tree.tag}>`
    : `<${tree.tag}${attributes}/>`;
}

const usedStyles = item => item.kind === "text" ? [styleName(item)] : item.kind === "group" ? item.items.flatMap(usedStyles) : [];

// A page as an SVG file that needs nothing else. `fonts` gives the text fonts
// as data URLs, by style; the file holds the ones it uses.
export function pageToFile(page, fonts, title = "") {
  const tree = pageToTree(page, {purpose: "export"});
  const styles = new Set(page.layers.filter(layer => layer.export).flatMap(layer => layer.items.flatMap(usedStyles)));
  const rules = [...styles].map(style => `@font-face { font-family: '${textFont.family}'; font-weight: ${/bold/i.test(style) ? "bold" : "normal"}; ` +
    `font-style: ${/italic/i.test(style) ? "italic" : "normal"}; src: url(${fonts[style]}) format('woff2'); }`);
  tree.children.unshift(...(title ? [node("title", {}, [title])] : []), ...(rules.length ? [node("style", {}, [rules.join("\n")])] : []));
  return `<?xml version="1.0" encoding="UTF-8"?>\n${treeToMarkup(tree)}\n`;
}

export function treeToElement(tree, dom) {
  if (typeof tree === "string") return dom.createTextNode(tree);
  const element = dom.createElementNS(NAMESPACE, tree.tag);
  for (const [key, value] of Object.entries(tree.attributes))
    if (key !== "xmlns") element.setAttribute(key, value);
  element.append(...tree.children.map(child => treeToElement(child, dom)));
  return element;
}
