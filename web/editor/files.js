// Files, the recovery copy, PNG export and printing.
import {parseDocument, serializeDocument} from "../model/document.js";
import {drawPage, fontString} from "../render/canvas.js";
import {withResolution} from "../render/png.js";
import {pageToTree, treeToElement} from "../render/svg.js";

const RECOVERY_KEY = "mezzoforte.recovery";

export function fileName(document) {
  const title = document.freeItems.find(item => item.role === "title")?.text ?? "";
  // Characters that some file systems refuse become spaces.
  const clean = title.replace(/[\\/:*?"<>|\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).trim();
  return clean || "Untitled";
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), {href: url, download: name});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const saveFile = (score, name) =>
  download(new Blob([serializeDocument(score)], {type: "application/json"}), `${name}.mezzo`);

export const readFile = async file =>
  ({document: parseDocument(await file.text()), name: file.name.replace(/\.(mezzo|json)$/i, "")});

// Storage can be missing or full; the editor must keep working without it.
export const recovery = {
  write(score, name) {
    try {
      localStorage.setItem(RECOVERY_KEY, JSON.stringify({savedAt: Date.now(), name, text: serializeDocument(score)}));
      return true;
    } catch { return false; }
  },
  read() {
    try {
      const {savedAt, name, text} = JSON.parse(localStorage.getItem(RECOVERY_KEY));
      return {document: parseDocument(text), name: name === null ? null : String(name), savedAt: new Date(savedAt)};
    } catch { return null; }
  },
  clear() { try { localStorage.removeItem(RECOVERY_KEY); } catch { /* nothing to clear */ } },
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

export async function exportPng(scene, numbers, dpi, name) {
  await loadFonts();
  for (const number of numbers) {
    const page = scene.pages[number - 1];
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(page.width / 25.4 * dpi);
    canvas.height = Math.round(page.height / 25.4 * dpi);
    const context = canvas.getContext("2d");
    if (context) drawPage(context, page, dpi / 25.4);
    const blob = context && await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("the image is too large for this browser; choose a lower resolution");
    const bytes = withResolution(new Uint8Array(await blob.arrayBuffer()), dpi);
    const suffix = scene.pages.length > 1 ? `-${number}` : "";
    download(new Blob([bytes], {type: "image/png"}), `${name}${suffix}.png`);
    canvas.width = canvas.height = 0;   // frees the memory at once
  }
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
