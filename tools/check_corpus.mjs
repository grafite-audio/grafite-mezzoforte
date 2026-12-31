// Reads real scores, lays them out and reports what goes wrong. The scores stay
// out of the repository: by default they are in local/musicxml, which git ignores.
//
//   node tools/check_corpus.mjs [folder or file ...] [--write] [--all]
//
// --write  also exports each score again and compares its notes
// --all    names every score of a list, not only the first ones
import {readdirSync, readFileSync, statSync} from "node:fs";
import {join, relative} from "node:path";
import {fileURLToPath} from "node:url";
import {soundsOf} from "../web/model/music.js";
import {readMusicXml} from "../web/exchange/musicxml-read.js";
import {writeMusicXml} from "../web/exchange/musicxml-write.js";
import {readMxl} from "../web/exchange/mxl.js";
import {decodeText} from "../web/exchange/xml.js";
import {layoutDocument} from "../web/layout/layout.js";
import {boxOf} from "../web/layout/music/shapes.js";

const options = process.argv.slice(2), flags = options.filter(option => option.startsWith("--"));
const roots = options.filter(option => !option.startsWith("--"));
if (!roots.length) roots.push(fileURLToPath(new URL("../local/musicxml", import.meta.url)));
const filesIn = path => statSync(path).isDirectory() ? readdirSync(path).sort().flatMap(name => filesIn(join(path, name)))
  : /\.(musicxml|mxl|xml)$/i.test(path) ? [path] : [];

const found = new Map();
const report = (kind, name) => { if (!found.has(kind)) found.set(kind, new Set()); found.get(kind).add(name); };
const overlap = ([a, b, c, d], [e, f, g, h], by) => a + c > e + by && e + g > a + by && b + d > f + by && f + h > b + by;
const notes = score => score.voices.flatMap(voice => voice.events.flatMap(soundsOf)).reduce((total, {notes: list = []}) => total + list.length, 0);

// Heads, accidentals, signs and words that cover each other, or leave the page.
function checkPage(page, space, name) {
  const shapes = page.layers.flatMap(layer => layer.items).flatMap(item => ["note", "rest"].includes(item.role)
    ? item.items.filter(child => child.kind === "glyph" && !child.name.startsWith("flag")).map(child => ({owner: item, kind: child.name, box: boxOf(child)}))
    : ["clef", "key", "time", "mark", "lyric", "tuplet", "fingering", "ending", "measure-number", "trill-line", "long-rest"].includes(item.role) ? [{owner: item, kind: item.role, box: boxOf(item)}] : [])
    .sort((a, b) => a.box[0] - b.box[0]);
  shapes.forEach((shape, i) => {
    const [x, y, w, h] = shape.box;
    if (x < 0 || y < 0 || x + w > page.width || y + h > page.height) report(`off the page: ${shape.kind}`, name);
    for (let k = i + 1; k < shapes.length && shapes[k].box[0] < x + w; k++) {
      const other = shapes[k];
      // Two voices may share a head.
      const shared = shape.kind === other.kind && (shape.kind === "key" || (shape.kind.startsWith("notehead") && Math.abs(y - other.box[1]) < space));
      if (shape.owner !== other.owner && !shared && overlap(shape.box, other.box, space * 0.08)) report(`overlap: ${[shape.kind, other.kind].sort().join(" and ")}`, name);
    }
  });
}

const files = roots.flatMap(filesIn);
let pages = 0, slowest = [0, ""];
for (const file of files) {
  const name = relative(roots[0], file) || file;
  try {
    const bytes = new Uint8Array(readFileSync(file));
    const {document, missing} = readMusicXml(decodeText(await readMxl(bytes) ?? bytes));
    const start = performance.now();
    const scene = layoutDocument(document), time = performance.now() - start;
    if (time > slowest[0]) slowest = [time, name];
    pages += scene.pages.length;
    for (const text of missing) report(`not imported: ${text}`, name);
    for (const code of scene.warnings) report(`warning: ${code}`, name);
    if (scene.pages.some(page => page.slots.some(slot => ["overfull", "incomplete"].includes(slot.status)))) report("measures not full", name);
    for (const page of scene.pages) checkPage(page, document.style.staffHeight / 4, `${name} p. ${page.number}`);
    if (flags.includes("--write") && notes(readMusicXml(writeMusicXml(document)).document) !== notes(document)) report("ERROR: notes lost in an export", name);
  } catch (error) { report(`ERROR: ${error.message}`, name); }
}
for (const [kind, names] of [...found].sort(([a], [b]) => a < b ? -1 : 1)) {
  const list = [...names];
  console.log(`${kind}: ${list.length}\n    ${(flags.includes("--all") ? list : list.slice(0, 4)).join("\n    ")}`);
}
console.log(`${files.length} scores, ${pages} pages; the slowest layout took ${Math.round(slowest[0])} ms (${slowest[1]})`);
if (!files.length || [...found.keys()].some(kind => kind.startsWith("ERROR"))) process.exitCode = 1;
