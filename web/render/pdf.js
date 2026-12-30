// Writes the pages of a scene as a PDF file: vector shapes, one shared form
// for each music symbol, and text in embedded fonts cut down to what is used.
// It needs no page, only the bytes of the fonts.
import font from "../data/music-font.js";
import textFont from "../data/text-font.js";

const MM = 72 / 25.4;                 // points in a millimetre
const number = value => String(Math.round(value * 1e5) / 1e5);
const numbers = (...values) => values.map(number).join(" ");
export const styleName = ({bold, italic}) => bold ? italic ? "boldItalic" : "bold" : italic ? "italic" : "regular";

// The tables of a TrueType font that a PDF needs.
class TrueType {
  #glyphs = new Map();
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.tables = new Map(Array.from({length: this.view.getUint16(4)}, (_, i) => {
      const at = 12 + i * 16;
      return [String.fromCharCode(...bytes.subarray(at, at + 4)), {offset: this.view.getUint32(at + 8), length: this.view.getUint32(at + 12)}];
    }));
    this.unitsPerEm = this.#short("head", 18);
    this.count = this.#short("maxp", 4);
    this.metrics = this.#short("hhea", 34);
    this.longOffsets = this.#short("head", 50) === 1;
    this.#readCharacters();
  }
  #short(table, at) { return this.view.getUint16(this.tables.get(table).offset + at); }
  signed(table, at) { return this.view.getInt16(this.tables.get(table).offset + at); }
  #readCharacters() {
    const {view} = this, start = this.tables.get("cmap").offset;
    for (let i = 0; i < view.getUint16(start + 2); i++) {
      const table = start + view.getUint32(start + 4 + i * 8 + 4);
      if (view.getUint16(table) !== 4) continue;
      const segments = view.getUint16(table + 6) / 2;
      const ends = table + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
      for (let k = 0; k < segments; k++) {
        const range = view.getUint16(ranges + k * 2), delta = view.getUint16(deltas + k * 2);
        for (let code = view.getUint16(starts + k * 2); code <= view.getUint16(ends + k * 2) && code < 0xFFFF; code++) {
          const glyph = range ? view.getUint16(ranges + k * 2 + range + (code - view.getUint16(starts + k * 2)) * 2) : code;
          if (glyph || !range) this.#glyphs.set(code, (glyph + delta) & 0xFFFF);
        }
      }
      return;
    }
    throw new Error("the font has no character table");
  }
  glyph(character) { return this.#glyphs.get(character.codePointAt(0)) ?? 0; }
  width(glyph) { return this.#short("hmtx", Math.min(glyph, this.metrics - 1) * 4) * 1000 / this.unitsPerEm; }
  #range(glyph) {
    const loca = this.tables.get("loca").offset;
    return [glyph, glyph + 1].map(i => this.longOffsets ? this.view.getUint32(loca + i * 4) : this.view.getUint16(loca + i * 2) * 2);
  }
  // The same font with the outlines of some glyphs only; numbers stay.
  subset(wanted) {
    const glyf = this.tables.get("glyf").offset, kept = new Set([0, ...wanted]);
    // Accented letters refer to the glyphs they are made of.
    for (const glyph of kept) {
      const [from, to] = this.#range(glyph);
      if (to - from < 10 || this.view.getInt16(glyf + from) >= 0) continue;
      for (let at = glyf + from + 10, more = true; more;) {
        const flags = this.view.getUint16(at);
        kept.add(this.view.getUint16(at + 2));
        at += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
        more = Boolean(flags & 0x20);
      }
    }
    const offsets = new DataView(new ArrayBuffer((this.count + 1) * 4)), outlines = [];
    let size = 0;
    for (let glyph = 0; glyph < this.count; glyph++) {
      offsets.setUint32(glyph * 4, size);
      if (!kept.has(glyph)) continue;
      const [from, to] = this.#range(glyph);
      const piece = new Uint8Array((to - from + 3) & ~3);
      piece.set(this.bytes.subarray(glyf + from, glyf + to));
      outlines.push(piece);
      size += piece.length;
    }
    offsets.setUint32(this.count * 4, size);
    const copy = name => { const {offset, length} = this.tables.get(name); return this.bytes.slice(offset, offset + length); };
    const head = copy("head"), post = new Uint8Array(32);
    new DataView(head.buffer).setInt16(50, 1);
    new DataView(head.buffer).setUint32(8, 0);
    new DataView(post.buffer).setUint32(0, 0x00030000);
    const tables = [["cvt ", null], ["fpgm", null], ["glyf", join(outlines)], ["head", head], ["hhea", null], ["hmtx", null], ["loca", new Uint8Array(offsets.buffer)],
      ["maxp", null], ["post", post], ["prep", null]].filter(([name, data]) => data || this.tables.has(name)).map(([name, data]) => [name, data ?? copy(name)]);
    return buildFont(tables);
  }
}

function buildFont(tables) {
  const count = tables.length, power = 2 ** Math.floor(Math.log2(count));
  const header = new DataView(new ArrayBuffer(12 + count * 16));
  header.setUint32(0, 0x00010000);
  [count, power * 16, Math.log2(power), (count - power) * 16].forEach((value, i) => header.setUint16(4 + i * 2, value));
  const pieces = [new Uint8Array(header.buffer)];
  let at = header.byteLength;
  tables.forEach(([name, data], i) => {
    const padded = new Uint8Array((data.length + 3) & ~3);
    padded.set(data);
    const view = new DataView(padded.buffer), entry = 12 + i * 16;
    let sum = 0;
    for (let k = 0; k < padded.length; k += 4) sum = (sum + view.getUint32(k)) >>> 0;
    [...name].forEach((letter, k) => header.setUint8(entry + k, letter.charCodeAt(0)));
    [sum, at, data.length].forEach((value, k) => header.setUint32(entry + 4 + k * 4, value));
    pieces.push(padded);
    at += padded.length;
  });
  return join(pieces);
}

function join(pieces) {
  const result = new Uint8Array(pieces.reduce((total, piece) => total + piece.length, 0));
  let at = 0;
  for (const piece of pieces) { result.set(piece, at); at += piece.length; }
  return result;
}
const encode = text => Uint8Array.from(text, character => character.charCodeAt(0));
const deflate = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
const hex = (value, digits = 4) => value.toString(16).toUpperCase().padStart(digits, "0");
const unicode = text => `<FEFF${Array.from({length: text.length}, (_, i) => hex(text.charCodeAt(i))).join("")}>`;

// Collects objects; streams are compressed.
class Writer {
  #objects = [];
  reserve() { return this.#objects.push(null); }
  set(id, content) { this.#objects[id - 1] = encode(content); return id; }
  add(content) { return this.set(this.reserve(), content); }
  async stream(dictionary, bytes) {
    const data = await deflate(typeof bytes === "string" ? encode(bytes) : bytes);
    return this.#objects.push(join([encode(`<< ${dictionary} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, encode("\nendstream")]));
  }
  finish(root, info) {
    const pieces = [encode("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")], offsets = [];
    let at = pieces[0].length;
    const push = piece => { pieces.push(piece); at += piece.length; };
    this.#objects.forEach((object, i) => {
      offsets.push(at);
      push(encode(`${i + 1} 0 obj\n`)); push(object); push(encode("\nendobj\n"));
    });
    const start = at, size = offsets.length + 1;
    push(encode(`xref\n0 ${size}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}` +
      `trailer\n<< /Size ${size} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`));
    return join(pieces);
  }
}

// Draws items as PDF operators, in millimetres from the top left corner.
class Drawing {
  symbols = new Set();
  characters = new Map();     // style -> glyph number -> character
  missing = new Set();        // characters that the fonts do not have
  constructor(fonts) { this.fonts = fonts; }
  draw(item) { return this[item.kind](item); }
  line({x1, y1, x2, y2, width}) { return `${number(width)} w ${numbers(x1, y1)} m ${numbers(x2, y2)} l S\n`; }
  polygon({points}) { return `${points.map(([x, y], i) => `${numbers(x, y)} ${i ? "l" : "m"}`).join(" ")} f\n`; }
  path({d}) { return `${d.map(([command, ...values]) => `${numbers(...values)} ${{M: "m", L: "l", C: "c", Z: "h"}[command]}`).join(" ")} f\n`; }
  glyph({name, x, y, space}) {
    this.symbols.add(name);
    const scale = number(space / font.unitsPerSpace);
    return `q ${scale} 0 0 ${scale} ${numbers(x, y)} cm /${name} Do Q\n`;
  }
  text(item) {
    const style = styleName(item), face = this.fonts[style];
    if (!this.characters.has(style)) this.characters.set(style, new Map());
    const used = this.characters.get(style);
    let width = 0, codes = "";
    for (let character of item.content) {
      let glyph = face.glyph(character);
      if (!glyph) { this.missing.add(character); character = "?"; glyph = face.glyph(character); }
      used.set(glyph, character);
      codes += hex(glyph);
      width += face.width(glyph);
    }
    const x = item.x - {start: 0, middle: 0.5, end: 1}[item.align] * width * item.size / 1000;
    return `BT /${style} ${number(item.size)} Tf 1 0 0 -1 ${numbers(x, item.y)} Tm <${codes}> Tj ET\n`;
  }
  group({items}) { return items.map(item => this.draw(item)).join(""); }
}

async function writeSymbol(writer, name) {
  const {path, bbox: [x0, y0, x1, y1]} = font.glyphs[name], units = font.unitsPerSpace;
  const content = [...path.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, command, values]) => `${values.trim()} ${{M: "m", L: "l", C: "c", Z: "h"}[command]}`).join(" ");
  const box = [x0 * units - 1, -y1 * units - 1, x1 * units + 1, -y0 * units + 1];
  return writer.stream(`/Type /XObject /Subtype /Form /BBox [${numbers(...box)}]`, `${content} f`);
}

async function writeFont(writer, style, face, used) {
  const glyphs = [...used.keys()].sort((a, b) => a - b);
  // Six letters mark a font that holds only some of its characters.
  let sum = 7;
  for (const glyph of glyphs) sum = (sum * 31 + glyph) % 308915776;
  const tag = Array.from({length: 6}, () => { const letter = String.fromCharCode(65 + sum % 26); sum = Math.floor(sum / 26); return letter; }).join("");
  const name = `/${tag}+LibertinusSerif-${style[0].toUpperCase()}${style.slice(1)}`;
  const metrics = textFont.styles[style], italic = /italic/i.test(style), scale = 1000 / face.unitsPerEm;
  const box = [36, 38, 40, 42].map(at => face.signed("head", at) * scale);
  const file = face.subset(glyphs);
  const data = await writer.stream(`/Length1 ${file.length}`, file);
  const descriptor = writer.add(`<< /Type /FontDescriptor /FontName ${name} /Flags ${italic ? 70 : 6} /FontBBox [${numbers(...box)}] /ItalicAngle ${italic ? -12 : 0} ` +
    `/Ascent ${number(metrics.ascent * scale)} /Descent ${number(-metrics.descent * scale)} /CapHeight 645 /StemV ${/bold/i.test(style) ? 120 : 80} /FontFile2 ${data} 0 R >>`);
  const child = writer.add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont ${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
    `/FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /W [${glyphs.map(glyph => `${glyph} [${number(face.width(glyph))}]`).join(" ")}] >>`);
  // What each glyph means, so that text can be searched and copied.
  const rows = [];
  for (let i = 0; i < glyphs.length; i += 100) {
    const part = glyphs.slice(i, i + 100);
    rows.push(`${part.length} beginbfchar\n${part.map(glyph => `<${hex(glyph)}> ${unicode(used.get(glyph)).replace("FEFF", "")}`).join("\n")}\nendbfchar`);
  }
  const map = await writer.stream("", "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
    `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${rows.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`);
  return writer.add(`<< /Type /Font /Subtype /Type0 /BaseFont ${name} /Encoding /Identity-H /DescendantFonts [${child} 0 R] /ToUnicode ${map} 0 R >>`);
}

// `fonts` holds the bytes of the TrueType files: regular, bold, italic and
// boldItalic. Returns the file and the characters that were not in them.
export async function writePdf(scene, fonts, {title = ""} = {}) {
  const drawing = new Drawing(Object.fromEntries(Object.entries(fonts).map(([style, bytes]) => [style, new TrueType(bytes)])));
  const writer = new Writer(), tree = writer.reserve(), resources = writer.reserve(), pages = [];
  for (const page of scene.pages) {
    const content = page.layers.filter(layer => layer.export).map(layer => layer.items.map(item => drawing.draw(item)).join("")).join("");
    const width = page.width * MM, height = page.height * MM;
    const stream = await writer.stream("", `${numbers(MM, 0, 0, -MM, 0, height)} cm\n${content}`);
    pages.push(writer.add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${numbers(width, height)}] /Resources ${resources} 0 R /Contents ${stream} 0 R >>`));
  }
  const symbols = [], faces = [];
  for (const name of [...drawing.symbols].sort()) symbols.push(`/${name} ${await writeSymbol(writer, name)} 0 R`);
  for (const [style, used] of drawing.characters) faces.push(`/${style} ${await writeFont(writer, style, drawing.fonts[style], used)} 0 R`);
  writer.set(resources, `<< /XObject << ${symbols.join(" ")} >> /Font << ${faces.join(" ")} >> >>`);
  writer.set(tree, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(id => `${id} 0 R`).join(" ")}] >>`);
  const root = writer.add(`<< /Type /Catalog /Pages ${tree} 0 R /ViewerPreferences << /DisplayDocTitle ${title ? "true" : "false"} >> >>`);
  const info = writer.add(`<< /Title ${unicode(title)} /Producer (GRAFITE Mezzoforte) >>`);
  return {bytes: writer.finish(root, info), missing: [...drawing.missing]};
}
