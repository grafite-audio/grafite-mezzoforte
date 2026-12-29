// The Mezzoforte editor: state, commands and keyboard.
import {createDocument, parseDocument} from "./model/document.js";
import {History} from "./model/history.js";
import {measureContexts} from "./model/music.js";
import {layoutDocument} from "./layout/layout.js";
import {deleteItems, findItem, insertItem, kindOf, moveItems, musicIsOpen, newText, selectableIds, setItems, TEXT_PRESETS}
  from "./editor/commands.js";
import {claimRecovery, exportPng, fileName, loadFonts, preparePrinting, readFile, recovery, saveFile}
  from "./editor/files.js";
import {itemsOn, keepOnPage, selectedOn, union} from "./editor/geometry.js";
import {DURATIONS, NoteInput} from "./editor/note-input.js";
import {clearMeasure, deleteEvents, durationName, eventIds, locate} from "./editor/notes.js";
import {createLayers, createProperties} from "./editor/panels.js";
import {SignWriter} from "./editor/sign-writer.js";
import {deleteSigns, findSign, moveSigns, placeOfSign, toggleArticulation, toggleSpan} from "./editor/signs.js";
import {attachPointer} from "./editor/pointer.js";
import {openTextEditor} from "./editor/text-editor.js";
import {PageView, SCREEN_PIXELS_PER_MM} from "./editor/view.js";

const WARNINGS = {
  "two-voices-only": "Only the first two voices of each staff are drawn.",
  "no-tuplet-marks": "Tuplets are drawn without their number for now.",
  "measure-too-wide": "A measure is too full for the width of the page.",
  "system-too-tall": "The system is taller than the space available on the page.",
};
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const $ = id => document.getElementById(id);

let history = null, laidOut = null, name = null, message = "", canRecover = false, recoveryTimer = 0;

const app = {
  view: new PageView($("pages")),
  selection: [],     // texts, notes or signs, never mixed
  focus: null,       // {measure, staff} chosen by a click beside the notes
  placingText: false,
  showPage: false,   // the page tab was chosen while something is selected
  fullScale: SCREEN_PIXELS_PER_MM,
  get document() { return history.document; },
  get tool() { return app.input.active ? "notes" : app.placingText ? "text" : "select"; },
  get selectionKind() { return app.selection.length ? kindOf(app.document, app.selection[0]) : null; },
  // The measure and staff that the side panel is about.
  get currentPlace() {
    if (app.input.active) return app.input.place;
    const last = app.selection.at(-1);
    if (app.selectionKind === "sign") return placeOfSign(app.document, last);
    const found = last ? locate(app.document, last) : null;
    return found ? {measure: found.context.id, staff: found.voice.staff} : app.focus;
  },

  // Returns false, and shows why, when the change is not possible.
  commit(label, operations, options) {
    try {
      message = "";
      history.commit(label, operations, options);
      return true;
    } catch (error) {
      // "freeItems[0].font.size" + "must be…" reads as "size must be…".
      const [first] = error.errors ?? [];
      message = `Not possible: ${first ? `${first.path.split(".").at(-1)} ${first.message}` : error.message}`;
      return false;
    } finally { showStatus(); }
  },
  // Runs a command that may explain why it cannot work.
  attempt(command) {
    try { return command(); } catch (error) { fail(`Not possible: ${error.message}.`); return false; }
  },
  fail: text => fail(text),
  say(text) { message = text; showStatus(); },
  refresh() {
    app.drawSelection();
    properties();
    showStatus();
  },
  select(ids, marks = []) {
    app.selection = ids;
    if (ids.length) app.focus = null;
    app.showPage = false;
    message = "";
    app.drawSelection(marks);
    if (app.selectionKind === "note") app.input.follow(locate(app.document, ids.at(-1))?.event);
    properties();
    showStatus();
  },
  focusOn(slot) {
    app.focus = slot && {measure: slot.measure, staff: slot.staff};
    app.select([]);
  },
  drawSelection(marks = []) {
    const chosen = new Set(app.selection);
    app.view.drawOverlay([...app.view.scene.pages.map((page, i) => ({
      page: i, boxes: selectedOn(page, chosen).map(item => item.box),
      issues: page.slots.filter(isIssue).map(slot => slot.box),
      place: app.focus && page.slots.find(slot => slot.measure === app.focus.measure && slot.staff === app.focus.staff)?.box,
    })), ...app.input.marks(), ...marks]);
  },
  deleteSelection() {
    if (app.selectionKind === "text") app.commit("Delete text", deleteItems(app.selection));
    else if (app.selectionKind === "sign") app.commit("Delete sign", deleteSigns(app.document, app.selection));
    else app.attempt(() => app.commit("Delete notes", deleteEvents(app.document, app.selection)));
  },
  setTool(tool) {
    if (tool === "notes") app.input.start();
    else if (app.input.active) app.input.stop();
    app.placingText = tool === "text";
    $("pages").classList.toggle("placing", tool === "text");
    app.refresh();
  },
  setZoom(zoom, x, y) {
    app.view.setZoom(zoom, x, y);
    showZoom();
  },
  // Opens the field for lyrics, chord symbols or words at a note.
  writeSign(kind, id) {
    if (app.tool === "notes") app.setTool("select");
    app.writer[kind](eventIds(app.document, [id])[0]);
  },
  // Edits an item of the document, or a new one that is not in it yet.
  editText(item, index) {
    const existing = Boolean(findItem(app.document, item.id));
    app.select(existing ? [item.id] : []);
    if (existing) app.view.setHidden(item.id, true);
    openTextEditor(app.view, item, index, app.document.page, TEXT_PRESETS[item.role].label, text => {
      if (existing) app.view.setHidden(item.id, false);
      if (text === null) return;
      const empty = text.trim() === "";
      if (!existing) {
        if (!empty && app.commit(`Add ${TEXT_PRESETS[item.role].label.toLowerCase()}`, insertItem({...item, text})))
          app.select([item.id]);
      } else if (!findItem(app.document, item.id)) return;
      else if (empty) app.commit("Delete text", deleteItems([item.id]));
      else app.commit("Edit text", setItems(app.document, [item.id], ["text"], text));
    });
  },
};
app.input = new NoteInput(app);
app.writer = new SignWriter(app);
const isIssue = slot => slot.status === "incomplete" || slot.status === "overfull";
const properties = createProperties(app, $("properties"));
const layers = createLayers(app, $("layers"));
const pointer = attachPointer(app);

const baseName = () => name ?? fileName(app.document);

function showZoom() {
  const choice = String(app.view.zoom);
  const select = $("zoom");
  let custom = select.querySelector("[data-custom]");
  if ([...select.options].some(option => option.value === choice && option !== custom)) custom?.remove();
  else {
    if (!custom) { custom = document.createElement("option"); custom.dataset.custom = ""; select.append(custom); }
    custom.value = choice;
    custom.textContent = `${Math.round(app.view.zoom * 100)}%`;
  }
  select.value = choice;
}

function showStatus() {
  const {pages, warnings} = app.view.scene;
  $("undo").disabled = !history.undoLabel;
  $("redo").disabled = !history.redoLabel;
  $("undo").title = history.undoLabel ? `Undo: ${history.undoLabel}` : "Nothing to undo";
  $("redo").title = history.redoLabel ? `Redo: ${history.redoLabel}` : "Nothing to redo";
  $("file-name").textContent = baseName() + (history.modified ? " · not saved" : "");
  document.title = `${history.modified ? "• " : ""}${baseName()} | Mezzoforte`;
  $("page-info").textContent = `${pages.length} page${pages.length > 1 ? "s" : ""} · ${pages[0].width} × ${pages[0].height} mm`;
  const extra = pages.length > app.view.scene.musicPages ? [`Page ${pages.length} stays because it has text.`] : [];
  const issue = pages.flatMap(page => page.slots).find(isIssue);
  if (issue) extra.push(`Measure ${numberOf(issue.measure)} is ${issue.status === "overfull" ? "too full" : "incomplete"}.`);
  $("notes").setAttribute("aria-pressed", String(app.input.active));
  $("notice").textContent = [message, ...warnings.map(code => WARNINGS[code]), ...extra].filter(Boolean).join(" ");
  $("selection").textContent = describe();
}

const SIGN_NAMES = {dynamic: "Dynamic", direction: "Words", chord: "Chord symbol", tempo: "Tempo", slur: "Slur", crescendo: "Crescendo", diminuendo: "Diminuendo"};
const numberOf = id => measureContexts(app.document).find(context => context.id === id).number;
const SIGNS = {"-2": "𝄫", "-1": "♭", 0: "", 1: "♯", 2: "𝄪"};

function describe() {
  const [first, ...more] = app.selection;
  if (app.tool === "text") return "Click where the text goes. Esc cancels.";
  if (app.tool === "notes") {
    const {measure, voice} = app.input.place;
    const {tuplet} = app.input;
    return `Writing voice ${voice}: ${durationName(app.input.duration)}${tuplet ? ` · ${tuplet.join(" in the time of ")} (${durationName(app.input.unit ?? app.input.base).replace(/half$/, "halve")}s)` : ""} · ${measure ? `measure ${numberOf(measure)}` : "new measure"}${app.input.slurFrom ? " · slur open, S ends it" : ""}`;
  }
  if (!first) return app.focus ? `Measure ${numberOf(app.focus.measure)}` : "Nothing selected";
  if (app.selectionKind === "sign") {
    if (more.length) return `${app.selection.length} signs selected`;
    const {type, value} = findSign(app.document, first);
    return `${SIGN_NAMES[type]}${value.text ? `: ${value.text}` : ""} · measure ${numberOf(placeOfSign(app.document, first).measure)}`;
  }
  const text = findItem(app.document, first);
  if (more.length) return `${text ? app.selection.length : eventIds(app.document, app.selection).length} ${text ? "texts" : "notes"} selected`;
  if (text) return `${TEXT_PRESETS[text.role].label}: ${text.text.split("\n")[0]}`;
  const {event, context, track, note: single} = locate(app.document, first);
  const pitches = (single ? [single] : event.notes ?? []).map(note => note.step + SIGNS[note.alter] + note.octave).join(" ");
  return `${pitches || "Rest"} · ${event.dur ? durationName(event.dur) : "whole measure"} · measure ${context.number}${track.voice > 1 ? `, voice ${track.voice}` : ""}`;
}

function saveRecovery() {
  clearTimeout(recoveryTimer);
  if (!canRecover) return;
  if (!history.modified) recovery.clear();
  else if (!recovery.write(app.document, name)) {
    canRecover = false;
    message = "The browser cannot keep a recovery copy. Save often.";
    showStatus();
  }
}

function changed() {
  if (laidOut !== app.document) {
    laidOut = app.document;
    app.view.show(layoutDocument(app.document));
    const allowed = selectableIds(app.document);
    app.selection = app.selection.filter(id => allowed.has(id) || (musicIsOpen(app.document) && locate(app.document, id)));
    if (app.focus && !(app.document.measures.some(({id}) => id === app.focus.measure) &&
      app.document.parts.some(part => part.staves.some(({id}) => id === app.focus.staff)))) app.focus = null;
    app.input.settle();
    app.drawSelection();
    properties();
    layers();
  }
  showStatus();
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(saveRecovery, 400);
}

function open(score, {fileName: opened = null, saved = true, notice = ""} = {}) {
  history = new History(score, {saved});
  name = opened;
  message = notice;
  app.selection = [];
  app.focus = null;
  app.input.active = app.placingText = false;
  $("pages").classList.remove("placing");
  history.subscribe(changed);
  changed();
  $("pages").scrollTo(0, 0);
}

const mayDiscard = () => !history.modified || confirm("Discard the changes that are not saved?");
const fail = text => { message = text; showStatus(); };

async function openFile(file) {
  try {
    const loaded = await readFile(file);
    if (mayDiscard()) open(loaded.document, {fileName: loaded.name});
  } catch (error) { fail(`Cannot open "${file.name}": ${error.message}`); }
}

function addText(role) {
  if (app.tool === "notes") app.setTool("select");
  if (role === "free") { app.select([]); app.setTool("text"); $("pages").focus({preventScroll: true}); return; }
  const present = app.document.freeItems.find(item => item.role === role);
  if (present && !selectableIds(app.document).has(present.id)) return fail(`The ${role} is on a hidden or locked layer.`);
  const textLayer = app.document.layers.find(layer => layer.id === "text");
  if (!present && (!textLayer.visible || textLayer.locked)) return fail("The text layer is hidden or locked.");
  const item = present ?? newText(app.document, role);
  const index = Number.isInteger(item.page) ? item.page - 1 : item.page === "all" ? 0 : 1;
  const page = app.view.pages[index];
  if (!page) return fail("This text starts on page 2, which does not exist yet.");
  page.scrollIntoView({block: item.anchor.v === "margin-top" ? "start" : "end"});
  app.editText(item, index);
}

function nudge(dx, dy) {
  if (app.selectionKind === "sign") {
    app.commit("Move sign", moveSigns(app.document, app.selection, dx, dy), {mergeKey: `nudge ${app.selection.join()}`});
    return;
  }
  const box = union(app.view.scene.pages.flatMap(page => itemsOn(page, new Set(app.selection)).map(item => item.box)));
  if (!box) return;
  const move = keepOnPage(box, app.document.page, dx, dy);
  app.commit("Move text", moveItems(app.document, app.selection, move.dx, move.dy),
    {mergeKey: `nudge ${app.selection.join()}`});
}

function selectNext(step) {
  const allowed = new Set(app.document.freeItems.map(item => item.id).filter(id => selectableIds(app.document).has(id)));
  const ids = [...new Set(app.view.scene.pages.flatMap(page => itemsOn(page, allowed).map(item => item.id)))];
  if (!ids.length) return;
  const at = ids.indexOf(app.selection.at(-1));
  const id = ids[at < 0 ? (step > 0 ? 0 : ids.length - 1) : (at + step + ids.length) % ids.length];
  app.select([id]);
  const index = app.view.scene.pages.findIndex(page => itemsOn(page, new Set([id])).length);
  app.view.container.querySelector(`.page:nth-child(${index + 1}) [data-id="${id}"]`)
    ?.scrollIntoView({block: "nearest", inline: "nearest"});
}

function zoomStep(direction) {
  const now = app.view.scale / app.fullScale;
  app.setZoom(direction > 0 ? ZOOM_STEPS.find(step => step > now * 1.001) ?? 8
    : ZOOM_STEPS.findLast(step => step < now * 0.999) ?? 0.25);
}

function selectNeighbour(step) {
  const {event: current, track} = locate(app.document, app.selection.at(-1));
  const ids = app.document.measures.flatMap(({id}) => {
    return app.document.voices.find(voice => voice.measure === id && voice.staff === track.staff && voice.voice === track.voice)?.events ?? [];
  }).map(event => event.id);
  const next = ids[ids.indexOf(current.id) + step];
  if (!next) return;
  app.select([next]);
  app.view.scene.pages.forEach((page, i) => { for (const item of itemsOn(page, new Set([next]))) app.view.reveal(i, item.box); });
}

// Keys for signs on the selected notes, or on the last one written.
const ARTICULATION_KEYS = {s: "staccato", v: "accent", n: "tenuto", o: "marcato"};
function signKey(event, key) {
  const ids = app.input.targets;
  const change = (label, make) => { app.attempt(() => app.commit(label, make(app.document, ids))); return true; };
  const span = type => change(type === "slur" ? "Slur" : "Hairpin", (score, wanted) => toggleSpan(score, wanted, type));
  if (event.shiftKey && ARTICULATION_KEYS[key]) return change("Articulation", (score, wanted) => toggleArticulation(score, wanted, ARTICULATION_KEYS[key]));
  if (key === "<" || key === ">") return !app.input.active && span(key === "<" ? "crescendo" : "diminuendo");
  if (event.shiftKey) return false;
  if (key === "s") { if (app.input.active) app.input.slur(); else span("slur"); return true; }
  if (key !== "l" && key !== "h") return false;
  const [id] = ids;
  if (!id) return false;
  app.writeSign(key === "l" ? "lyrics" : "chords", id);
  return true;
}

// Keys for selected notes. Returns whether the key was used.
function noteKey(event, key) {
  const digit = DURATIONS.find(([number]) => number === key);
  const {input} = app;
  if (signKey(event, key)) return true;
  if (digit) input.setBase(digit[1]);
  else if (/^[a-g]$/.test(key) && event.shiftKey) input.addLetter(key);
  else if (key === "t") input.tie();
  else if (key === ".") input.toggleDot();
  else if (key === "ArrowLeft") selectNeighbour(-1);
  else if (key === "ArrowRight") selectNeighbour(1);
  else if (key === "ArrowUp") input.pitch(event.shiftKey ? 7 : 1);
  else if (key === "ArrowDown") input.pitch(event.shiftKey ? -7 : -1);
  else if (key === "+" || key === "=") input.semitone(1);
  else if (key === "-") input.semitone(-1);
  else return false;
  return true;
}

const commands = {
  notes() { app.setTool(app.tool === "notes" ? "select" : "notes"); $("pages").focus({preventScroll: true}); },
  new() { if (mayDiscard()) open(createDocument()); },
  open() { $("file").click(); },
  save() {
    saveFile(app.document, baseName());
    name = baseName();
    history.markSaved();
  },
  undo() { message = ""; history.undo(); },
  redo() { message = ""; history.redo(); },
  png() { $("png-dialog").showModal(); },
  async print() { await loadFonts(); print(); },
};
for (const button of document.querySelectorAll("[data-command]"))
  button.addEventListener("click", () => commands[button.dataset.command]());

$("file").addEventListener("change", event => {
  const [file] = event.target.files;
  event.target.value = "";   // the same file can be opened again
  if (file) openFile(file);
});
$("add-text").addEventListener("change", event => {
  const role = event.target.value;
  event.target.value = "";
  addText(role);
});
$("sample").addEventListener("change", async event => {
  const sample = event.target.value;
  event.target.value = "";
  try {
    const response = await fetch(`samples/${sample}.mezzo`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const score = parseDocument(await response.text());
    if (mayDiscard()) open(score);
  } catch (error) { fail(`Cannot open the sample: ${error.message}`); }
});
$("zoom").addEventListener("change", event =>
  app.setZoom(event.target.value === "fit" ? "fit" : Number(event.target.value)));
$("png-dialog").addEventListener("close", async event => {
  if (event.target.returnValue !== "export") return;
  event.target.returnValue = "";
  const area = $("pages").getBoundingClientRect();
  const {pages} = app.view.scene;
  const numbers = $("png-pages").value === "all" ? pages.map(page => page.number)
    : [app.view.nearestPage(area.top + area.height / 2) + 1];
  try { await exportPng(app.view.scene, numbers, Number($("png-dpi").value), baseName()); }
  catch (error) { fail(`PNG export failed: ${error.message}`); }
});

const ARROWS = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
addEventListener("keydown", event => {
  if (event.isComposing || document.querySelector("dialog[open]")) return;
  const field = event.target.closest?.("input, select, textarea");
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.metaKey) {
    if (event.altKey) return;
    const command = {s: "save", o: "open", p: "print", z: event.shiftKey ? "redo" : "undo", y: "redo"}[key];
    if (command && !(field?.matches("textarea, [type=text]") && ["undo", "redo"].includes(command))) {
      event.preventDefault();
      if (!pointer.active) commands[command]();
    } else if (key === "a" && !field) {
      event.preventDefault();
      if (pointer.active || app.tool === "notes") return;
      // All notes, or all texts where there are no notes or texts are selected.
      const ids = [...selectableIds(app.document)];
      const kinds = ids.map(id => kindOf(app.document, id));
      const wanted = app.selectionKind ?? (kinds.includes("note") ? "note" : "text");
      app.select(ids.filter((_, i) => kinds[i] === wanted));
    }
    return;
  }
  if (event.key === "Escape") {
    if (pointer.cancel()) return;
    if (field) $("pages").focus({preventScroll: true});
    else if (app.tool !== "select") app.setTool("select");
    else app.focusOn(null);
    return;
  }
  if (field || pointer.active) return;
  if (app.tool === "notes") {
    if (signKey(event, key) || app.input.key(event, key)) event.preventDefault();
    return;
  }
  if (event.altKey) return;
  if (app.selectionKind === "note" && noteKey(event, key)) { event.preventDefault(); return; }
  const onButton = event.target.closest?.("button, summary");
  const arrow = ARROWS[event.key];
  if (arrow && app.selection.length) nudge(...arrow.map(value => value * (app.selectionKind === "sign" ? event.shiftKey ? 1 : 0.25 : event.shiftKey ? 5 : 0.5)));
  else if (["Delete", "Backspace"].includes(event.key) && app.selection.length) app.deleteSelection();
  else if (["Delete", "Backspace"].includes(event.key) && app.focus)
    app.attempt(() => app.commit("Clear measure", clearMeasure(app.document, app.focus.measure, app.focus.staff)));
  else if (event.key === "Enter" && !onButton && app.selection.length === 1 && app.selectionKind !== "note") {
    const [id] = app.selection;
    if (app.selectionKind === "sign") { event.preventDefault(); app.writer.editSign(id); return; }
    const index = app.view.scene.pages.findIndex(page => itemsOn(page, new Set([id])).length);
    app.editText(findItem(app.document, id), index);
  } else if (key === "t") addText("free");
  else if (key === "n") commands.notes();
  else if (key === "j") selectNext(1);
  else if (key === "k") selectNext(-1);
  else if (key === "+" || key === "=") zoomStep(1);
  else if (key === "-") zoomStep(-1);
  else if (key === "0") app.setZoom(1);
  else return;
  event.preventDefault();
});

// Dropping a file anywhere opens it instead of leaving the page.
addEventListener("dragover", event => event.preventDefault());
addEventListener("drop", event => {
  event.preventDefault();
  const [file] = event.dataTransfer.files;
  if (file) openFile(file);
});
addEventListener("pagehide", saveRecovery);
addEventListener("beforeunload", event => { if (history.modified && !canRecover) event.preventDefault(); });

open(createDocument());
preparePrinting(() => app.view.scene);
loadFonts().catch(() => {});
canRecover = await claimRecovery();
if (!canRecover) fail("Mezzoforte is open in another tab. This tab does not keep a recovery copy.");
else if (!history.modified) {
  const copy = recovery.read();
  if (copy) open(copy.document, {fileName: copy.name, saved: false,
    notice: `Restored the changes not saved on ${copy.savedAt.toLocaleString("en-GB")}.`});
}
