// Files, the recovery copy, exports and printing.
import {parseDocument, serializeDocument} from "../model/document.js";
import {readMusicXml} from "../exchange/musicxml-read.js";
import {writeMusicXml} from "../exchange/musicxml-write.js";
import {openMidi} from "../exchange/midi-read.js";
import {readMxl} from "../exchange/mxl.js";
import {decodeText} from "../exchange/xml.js";
import {layoutDocument} from "../layout/layout.js";
import {drawPage, fontString} from "../render/canvas.js";
import {writePdf} from "../render/pdf.js";
import {withResolution} from "../render/png.js";
import {pageToFile, pageToTree, treeToElement} from "../render/svg.js";
import {extractPart, partLabel} from "./parts.js";

const RECOVERY_KEY = "mezzoforte.recovery";      // and a name after it, one for each open score

// Characters that some file systems refuse become spaces.
const cleanName = text => text.replace(/[\\/:*?"<>|\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).trim();
export const fileName = document => cleanName(document.freeItems.find(item => item.role === "title")?.text ?? "") || "Untitled";

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), {href: url, download: name});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---- Opening and saving ----

const EXCHANGE = /\.(musicxml|xml|mxl)$/i;
const MIDI = /\.(midi?|kar|smf)$/i;
const OWN = {description: "Mezzoforte score", accept: {"application/json": [".mezzo"]}};
const ALL = {description: "Scores", accept: {"application/json": [".mezzo", ".json"], "application/vnd.recordare.musicxml+xml": [".musicxml", ".xml"],
  "application/vnd.recordare.musicxml": [".mxl"], "audio/midi": [".mid", ".midi"]}};
// Chrome lets a page write to a file that the user chose. Other browsers
// download a copy instead.
export const canWriteFiles = () => typeof showSaveFilePicker === "function";

// Runs a file dialog of the browser. Null when the user closes it.
async function choose(dialog) {
  try { return await dialog(); } catch (error) { if (error.name === "AbortError") return null; throw error; }
}
export const pickFiles = async () => await choose(() => showOpenFilePicker({types: [ALL], multiple: true})) ?? [];

// Reads a score. `missing` names what a MusicXML file had and we cannot hold.
// A MIDI file gives `midi` instead: the user has to choose how to read it.
export async function readFile(file) {
  const name = file.name.replace(/\.(mezzo|json|musicxml|xml|mxl|midi?|kar|smf)$/i, "");
  if (MIDI.test(file.name)) return {midi: openMidi(new Uint8Array(await file.arrayBuffer())), name};
  if (!EXCHANGE.test(file.name)) return {document: parseDocument(await file.text()), name, missing: null};
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {...readMusicXml(decodeText(await readMxl(bytes) ?? bytes)), name};
}

// Saves to `target`, {handle, modified}, or asks for a file. Returns the new
// target and name, or null when the user gave up. `mayReplace` is asked when
// another program changed the file in the meantime.
export async function saveFile(score, name, target, mayReplace) {
  const text = serializeDocument(score);
  if (!canWriteFiles()) {
    download(new Blob([text], {type: "application/json"}), `${name}.mezzo`);
    return {target: null, name};
  }
  const handle = target?.handle ?? await choose(() => showSaveFilePicker({suggestedName: `${name}.mezzo`, types: [OWN]}));
  if (!handle) return null;
  if (target) {
    if (await handle.requestPermission?.({mode: "readwrite"}) === "denied") return null;
    const now = await handle.getFile().catch(() => null);      // it may have been deleted
    if (now && now.lastModified !== target.modified && !mayReplace()) return null;
  }
  const stream = await handle.createWritable();
  await stream.write(text);
  await stream.close();
  return {target: {handle, modified: (await handle.getFile()).lastModified}, name: handle.name.replace(/\.(mezzo|json)$/i, "")};
}

// Storage can be missing or full; the editor must keep working without it.
const recoveryKey = key => key ? `${RECOVERY_KEY}.${key}` : RECOVERY_KEY;
export const recovery = {
  write(key, score, name) {
    try {
      localStorage.setItem(recoveryKey(key), JSON.stringify({savedAt: Date.now(), name, text: serializeDocument(score)}));
      return true;
    } catch { return false; }
  },
  // All the copies, in the order of their scores. Until 0.21.0 there was only one, without a key.
  read() {
    let keys = [];
    try { keys = Object.keys(localStorage).filter(key => key === RECOVERY_KEY || key.startsWith(RECOVERY_KEY + ".")).sort(); } catch { /* none */ }
    return keys.flatMap(stored => {
      try {
        const {savedAt, name, text} = JSON.parse(localStorage.getItem(stored));
        return [{key: stored.slice(RECOVERY_KEY.length + 1), document: parseDocument(text), name: name === null ? null : String(name), savedAt: new Date(savedAt)}];
      } catch { return []; }
    });
  },
  clear(key) { try { localStorage.removeItem(recoveryKey(key)); } catch { /* nothing to clear */ } },
};

// Resolves to true when this tab is the only one that may use the recovery
// copy. The lock lasts until the tab closes.
export function claimRecovery() {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise(resolve => {
    navigator.locks.request("mezzoforte.recovery", {ifAvailable: true}, lock => {
      resolve(lock !== null);
      return lock && new Promise(() => {});
    }).catch(() => resolve(true));
  });
}

export const loadFonts = () => Promise.all([false, true].flatMap(bold => [false, true].map(italic =>
  document.fonts.load(fontString({bold, italic}, 16)))));

async function drawPng(scene, number, dpi) {
  const page = scene.pages[number - 1];
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(page.width / 25.4 * dpi);
  canvas.height = Math.round(page.height / 25.4 * dpi);
  const context = canvas.getContext("2d");
  if (context) drawPage(context, page, dpi / 25.4);
  const blob = context && await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("the image is too large for this browser; choose a lower resolution");
  const bytes = withResolution(new Uint8Array(await blob.arrayBuffer()), dpi);
  canvas.width = canvas.height = 0;   // frees the memory at once
  return bytes;
}

// ---- Exports ----

const STYLES = {regular: "Regular", bold: "Bold", italic: "Italic", boldItalic: "BoldItalic"};
const cached = {};
// The bytes of the text fonts: "ttf" for PDF, "woff2" for SVG.
function fontFiles(kind) {
  return cached[kind] ??= Promise.all(Object.entries(STYLES).map(async ([style, suffix]) => {
    const response = await fetch(`fonts/LibertinusSerif-${suffix}.${kind}`);
    if (!response.ok) throw new Error(`a font is missing (HTTP ${response.status})`);
    return [style, new Uint8Array(await response.arrayBuffer())];
  })).then(Object.fromEntries).catch(error => { delete cached[kind]; throw error; });
}
const dataUrl = bytes => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:font/woff2;base64,${btoa(text)}`;
};

// Downloads the score, one part or every part. `what` is "score", "parts" or
// the id of a part; `pages` a page number or "all". Returns remarks to show.
export async function exportScore(score, name, {what, format, pages = "all", dpi = 300}) {
  const single = id => ({document: extractPart(score, id), name: cleanName(`${name} - ${partLabel(score, id)}`)});
  const jobs = what === "score" ? [{document: score, name}] : what === "parts" ? score.parts.map(part => single(part.id)) : [single(what)];
  // Parts with the same name must not share a file.
  const taken = new Map();
  for (const job of jobs) {
    const count = (taken.get(job.name) ?? 0) + 1;
    taken.set(job.name, count);
    if (count > 1) job.name += ` ${count}`;
  }
  const unknown = new Set();
  let files = 0;
  const send = async (content, type, file) => {
    // Browsers drop downloads that follow each other too closely.
    if (files++) await new Promise(resolve => setTimeout(resolve, 300));
    download(new Blob([content], {type}), file);
  };
  for (const {document: own, name: base} of jobs) {
    if (format === "mezzo") { await send(serializeDocument(own), "application/json", `${base}.mezzo`); continue; }
    if (format === "musicxml") { await send(writeMusicXml(own), "application/vnd.recordare.musicxml+xml", `${base}.musicxml`); continue; }
    const scene = layoutDocument(own), title = own.freeItems.find(item => item.role === "title")?.text.replace(/\s+/g, " ") ?? base;
    if (format === "pdf") {
      const {bytes, missing} = await writePdf(scene, await fontFiles("ttf"), {title});
      for (const character of missing) unknown.add(character);
      await send(bytes, "application/pdf", `${base}.pdf`);
      continue;
    }
    if (format === "png") await loadFonts();
    const fonts = format === "svg" && Object.fromEntries(Object.entries(await fontFiles("woff2")).map(([style, bytes]) => [style, dataUrl(bytes)]));
    for (const page of scene.pages.filter(page => pages === "all" || page.number === pages)) {
      const suffix = scene.pages.length > 1 ? `-${page.number}` : "";
      if (format === "png") await send(await drawPng(scene, page.number, dpi), "image/png", `${base}${suffix}.png`);
      else await send(pageToFile(page, fonts, title), "image/svg+xml", `${base}${suffix}.svg`);
    }
  }
  return unknown.size ? `These characters are not in the font and became "?": ${[...unknown].join(" ")}` : "";
}

// Fills the print area whenever the browser prints, also from its own menu.
export function preparePrinting(getScene) {
  const area = document.getElementById("print-area");
  const {sheet} = document.querySelector('link[rel="stylesheet"]');
  const rule = sheet.insertRule("@page { margin: 0 }", sheet.cssRules.length);
  addEventListener("beforeprint", () => {
    const scene = getScene();
    const {width, height} = scene.pages[0];
    sheet.deleteRule(rule);
    sheet.insertRule(`@page { size: ${width}mm ${height}mm; margin: 0 }`, rule);
    area.replaceChildren(...scene.pages.map(page => treeToElement(pageToTree(page, {purpose: "export"}), document)));
  });
  addEventListener("afterprint", () => area.replaceChildren());
}
