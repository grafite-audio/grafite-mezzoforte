// Just enough XML for MusicXML: a parser that gives plain objects and a writer.
// No browser access, so that Node can test both.

const ENTITIES = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'"};
const decode = text => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name) => {
  if (name[0] !== "#") return ENTITIES[name] ?? whole;
  const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10FFFF ? String.fromCodePoint(code) : whole;
});

// Text from the bytes of a file, which may be UTF-16 or say its own encoding.
export function decodeText(bytes) {
  const [a, b] = bytes;
  const encoding = (a === 0xFF && b === 0xFE) || (a === 0x3C && b === 0) ? "utf-16le" : (a === 0xFE && b === 0xFF) || (a === 0 && b === 0x3C) ? "utf-16be"
    : new TextDecoder("latin1").decode(bytes.subarray(0, 200)).match(/^[^>]*encoding\s*=\s*["']([\w-]+)["']/)?.[1] ?? "utf-8";
  try { return new TextDecoder(encoding).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

// An element: its name, attributes and children, and the text inside it.
export class Element {
  children = [];
  text = "";
  constructor(name, attributes = {}) { this.name = name; this.attributes = attributes; }
  all(name) { return this.children.filter(child => child.name === name); }
  // The first element along a path of names, such as "work/work-title".
  find(path) {
    const [name, ...rest] = path.split("/");
    const child = this.children.find(item => item.name === name);
    return !rest.length ? child ?? null : child?.find(rest.join("/")) ?? null;
  }
  has(path) { return this.find(path) !== null; }
  value(path) { return this.find(path)?.text.trim() || null; }
  number(path) {
    const value = this.value(path);
    return value !== null && Number.isFinite(Number(value)) ? Number(value) : null;
  }
}

// Comments, processing instructions and the document type are skipped.
const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gy;

export function parseXml(source) {
  const root = new Element("");
  const open = [root];
  const text = source.replace(/^\uFEFF/, "").trimEnd();
  TOKEN.lastIndex = 0;
  let at = 0;
  for (let match; at < text.length; at = TOKEN.lastIndex) {
    match = TOKEN.exec(text);
    if (!match) throw new Error("is not valid XML");
    const [, data, closing, name, attributes, empty, content] = match;
    if (data !== undefined) open.at(-1).text += data;
    else if (content !== undefined) open.at(-1).text += decode(content);
    else if (closing) { if (open.length < 2 || open.pop().name !== name) throw new Error("is not valid XML"); }
    else if (name) {
      const element = new Element(name, Object.fromEntries([...attributes.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
        .map(([, key, double, single]) => [key, decode(double ?? single)])));
      open.at(-1).children.push(element);
      if (!empty) open.push(element);
      if (open.length > 200) throw new Error("is nested too deeply");
    }
  }
  if (open.length !== 1 || root.children.length !== 1) throw new Error("is not valid XML");
  return root.children[0];
}

// el("note", {"print-object": "no"}, el("rest")) and so on. Null and false
// children disappear, and so do attributes without a value.
export const el = (name, attributes = {}, ...children) => ({name, attributes, children: children.flat().filter(child => child !== null && child !== false && child !== undefined)});

// Characters that XML cannot hold are left out.
const escape = value => String(value).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
  .replace(/[&<>"]/g, character => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[character]);

export function writeXml({name, attributes, children}, indent = "") {
  const start = `${indent}<${name}${Object.entries(attributes).filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => ` ${key}="${escape(value)}"`).join("")}`;
  if (!children.length) return `${start}/>\n`;
  if (children.every(child => typeof child !== "object")) return `${start}>${children.map(escape).join("")}</${name}>\n`;
  return `${start}>\n${children.map(child => writeXml(child, `${indent} `)).join("")}${indent}</${name}>\n`;
}
