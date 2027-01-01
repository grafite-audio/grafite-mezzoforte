// The Mezzoforte editor: state, commands and keyboard.
import {parseDocument} from "./model/document.js";
import {History} from "./model/history.js";
import {measureContexts, soundsOf, staffList} from "./model/music.js";
import {layoutDocument} from "./layout/layout.js";
import {deleteItems, findItem, insertItem, kindOf, moveItems, musicIsOpen, newText, selectableIds, setItems, TEXT_PRESETS}
  from "./editor/commands.js";
import {copyNotes, cutNotes, parseFragment, pasteNotes, serializeFragment} from "./editor/clipboard.js";
import {canWriteFiles, claimRecovery, exportScore, fileName, loadFonts, pickFiles, preparePrinting, readFile, recovery, saveFile}
  from "./editor/files.js";
import {itemsOn, keepOnPage, selectedOn, union} from "./editor/geometry.js";
import {DURATIONS, NoteInput} from "./editor/note-input.js";
import {addGrace, deleteEvents, durationName, eventIds, locate} from "./editor/notes.js";
import {moveNotes} from "./editor/move.js";
import {addMeasures, clearMeasures, deleteMeasures, insertMeasure} from "./editor/measures.js";
import {copyMeasures, copyStretch, insertMeasures, overwriteMeasures, parseMeasures, serializeMeasures} from "./editor/measure-clipboard.js";
import {keyNames, measureCommands, menuEntries} from "./editor/context-menu.js";
import {createContextMenu, createHelp, createMenus} from "./editor/menus.js";
import {MidiKeyboard} from "./editor/midi-keyboard.js";
import {createMidiWindow} from "./editor/midi-window.js";
import {createPalettes} from "./editor/palettes.js";
import {createPerform} from "./editor/perform.js";
import {createProperties} from "./editor/properties.js";
import {SignWriter} from "./editor/sign-writer.js";
import {deleteSigns, findSign, moveEnd, moveSigns, placeOfSign, toggleArticulation, toggleHairpin, toggleSlur} from "./editor/signs.js";
import {INTERVALS, transpose} from "./editor/transpose.js";
import {createScoreTabs} from "./editor/score-tabs.js";
import {partLabel} from "./editor/parts.js";
import {attachPointer} from "./editor/pointer.js";
import {openTextEditor} from "./editor/text-editor.js";
import {createStart} from "./editor/start.js";
import {createScore} from "./editor/templates.js";
import {PageView, SCREEN_PIXELS_PER_MM} from "./editor/view.js";

const WARNINGS = {
  "two-voices-only": "Only the first two voices of each staff are drawn.",
  "no-tuplet-marks": "Tuplets are drawn without their number for now.",
  "measure-too-wide": "A measure is too full for the width of the page.",
  "system-too-tall": "The system is taller than the space available on the page.",
};
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const $ = id => document.getElementById(id);

// The open scores, one for each tab: {key, history, name, target}, with what the
// window goes back to when the tab is chosen again: {selection, focus, zoom, scroll}.
// `target` is the file that Save writes to, {handle, modified}; `blank` is the
// empty page of the start, which gives its place to the first score; `scene` is
// the layout of `laidOut`; `kept` is the document in the recovery copy.
const scores = [];
let current = null, shownDocument = null, saving = false, message = "", canRecover = false, recoveryTimer = 0;

const app = {
  view: new PageView($("pages")),
  selection: [],     // texts, notes or signs, never mixed
  // Measures chosen by a click beside the notes: {measure, last, staff, anchor}.
  // `measure` is the first, `anchor` the one that was clicked first.
  focus: null,
  allStaves: true,   // whether the chosen measures count in all staves or in one
  copied: null,      // the measures copied last in this window, for the buttons
  placingText: false,
  palette: "notes",  // the group open on the left
  tab: "selection",  // the tab open on the right
  shown: {palette: true, properties: true},
  onMac: /^Mac/.test(navigator.platform),
  fullScale: SCREEN_PIXELS_PER_MM,
  get document() { return current.history.document; },
  get scoreKey() { return current.key; },
  get tool() { return app.input.active ? "notes" : app.placingText ? "text" : "select"; },
  get selectionKind() { return app.selection.length ? kindOf(app.document, app.selection[0]) : null; },
  // The measure and staff that the side panel is about.
  get currentPlace() {
    if (app.input.active) return app.input.place;
    const last = app.selection.at(-1);
    if (app.selectionKind === "sign") return placeOfSign(app.document, last);
    const found = last ? locate(app.document, last) : null;
    return found ? {measure: found.context.id, staff: found.voice.staff, onset: found.onset} : app.focus;
  },

  get chosenMeasures() {
    if (!app.focus) return [];
    const ids = app.document.measures.map(({id}) => id);
    return ids.slice(ids.indexOf(app.focus.measure), ids.indexOf(app.focus.last) + 1);
  },
  // The measure that follows the chosen ones, or null at the end.
  get afterChosen() {
    const {measures} = app.document;
    return measures[measures.findIndex(({id}) => id === app.focus.last) + 1]?.id ?? null;
  },
  get chosenStaves() {
    const staves = staffList(app.document).map(({id}) => id);
    return app.allStaves ? staves : staves.filter(id => id === app.focus?.staff);
  },

  // Returns false, and shows why, when the change is not possible.
  commit(label, operations, options) {
    try {
      message = "";
      current.history.commit(label, operations, options);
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
    panels();
    showStatus();
  },
  select(ids, marks = []) {
    app.selection = ids;
    if (ids.length) app.focus = null;
    if (ids.length) app.tab = "selection";
    message = "";
    app.drawSelection(marks);
    if (app.selectionKind === "note") {
      const found = locate(app.document, ids.at(-1));
      app.input.follow(found?.grace?.value ?? found?.event);
    }
    panels();
    showStatus();
  },
  // Chooses a measure or, to `extend`, all those from the first one clicked.
  focusOn(slot, extend = false) {
    const order = id => app.document.measures.findIndex(measure => measure.id === id);
    const anchor = extend && app.focus ? app.focus.anchor : slot?.measure;
    const [measure, last] = [anchor, slot?.measure].sort((a, b) => order(a) - order(b));
    app.focus = slot && {measure, last, anchor, staff: extend && app.focus ? app.focus.staff : slot.staff};
    if (slot) app.tab = "selection";
    app.select([]);
  },
  openPalette(group) {
    app.palette = group;
    app.show("palette", true);
  },
  // Shows or hides the panel on the left, "palette", or on the right, "properties".
  show(panel, visible) {
    app.shown[panel] = visible;
    $(panel).hidden = !visible;
    $(`show-${panel}`).setAttribute("aria-checked", String(visible));
    remember();
    app.refresh();
  },
  chooseStaves(all) { app.allStaves = all; remember(); app.refresh(); },
  describe: () => describe(),
  addText: role => addText(role),
  addTextAt(index, x, y) {
    app.setTool("select");
    const item = newText(app.document, "free", {page: index + 1, x, y});
    item.anchor.dy -= item.font.size * 0.2;   // centres the line on the pointer
    app.editText(item, index);
  },
  openMenu: (at, x, y) => showMenu(menuEntries(app, at), x, y),
  insertEmpty(before) {
    app.attempt(() => app.commit("Insert measure", before ? insertMeasure(app.document, before) : addMeasures(app.document, 1)));
  },
  transpose: scope => openTranspose(scope),
  drawSelection(marks = []) {
    const chosen = new Set(app.selection);
    app.view.drawOverlay([...app.view.scene.pages.map((page, i) => ({
      page: i, boxes: selectedOn(page, chosen).map(item => item.box),
      issues: page.slots.filter(isIssue).map(slot => slot.box),
      breaks: page.slots.filter(slot => slot.break && slot.staff === app.document.parts[0].staves[0].id),
      places: placesOn(page),
    })), ...app.input.marks(), ...marks]);
  },
  deleteSelection() {
    if (app.selectionKind === "text") app.commit("Delete text", deleteItems(app.selection));
    else if (app.selectionKind === "sign") app.commit("Delete sign", deleteSigns(app.document, app.selection));
    else app.attempt(() => app.commit("Delete notes", deleteEvents(app.document, app.selection)));
  },
  // Moves the selected notes to the other voice, {voice: true}, or by a staff.
  moveNotes(to) {
    app.attempt(() => {
      const {operations, ids, lost} = moveNotes(app.document, app.selection, to);
      if (!app.commit("Move notes", operations)) return;
      app.select(ids);
      if (lost) fail(`${lost} slur${lost === 1 ? " was" : "s were"} removed: both ends must stay on one staff.`);
    });
  },
  // Adds a grace note and selects it, so that the arrows give it its pitch.
  addGrace(options) {
    app.attempt(() => {
      const {operations, ids} = addGrace(app.document, app.input.targets, options);
      if (app.commit("Add grace note", operations) && !app.input.active) app.select(ids);
    });
  },
  // Moves the "from" or "to" end of the selected slurs and hairpins.
  moveEnds(end, step) {
    const spans = app.selection.filter(id => hasEnds(findSign(app.document, id)));
    if (!spans.length) { fail("Select a slur or a hairpin to move its ends."); return; }
    app.attempt(() => app.commit("Move end of sign", spans.flatMap(id => moveEnd(app.document, id, end, step)),
      {mergeKey: `${end} ${spans.join()}`}));
  },
  setTool(tool) {
    if (tool === "notes" && app.input.active) return;
    if (tool === "notes") {
      app.input.start();
      if (app.input.active) app.palette = "notes";
    }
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
const hasEnds = sign => Boolean(sign && (sign.kind === "span" || sign.value.until));
const isIssue = slot => slot.status === "incomplete" || slot.status === "overfull";
const palettes = createPalettes(app, $("palette-groups"), $("palette"));
const properties = createProperties(app, $("tabs"), $("properties-body"));
const panels = () => { palettes(); properties(); };
const pointer = attachPointer(app);
const showMenu = createContextMenu(keyNames(app.onMac), () => $("pages").focus({preventScroll: true}));

const nameOf = score => score.name ?? fileName(score.history.document);
const baseName = () => nameOf(current);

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
  const {pages, warnings} = app.view.scene, {history} = current;
  $("undo").disabled = !history.undoLabel;
  $("redo").disabled = !history.redoLabel;
  $("undo").title = history.undoLabel ? `Undo: ${history.undoLabel}` : "Nothing to undo";
  $("redo").title = history.redoLabel ? `Redo: ${history.redoLabel}` : "Nothing to redo";
  $("file-name").textContent = baseName() + (history.modified ? " · not saved" : "");
  showScores(scores.map(score => ({key: score.key, name: nameOf(score), modified: score.history.modified, current: score === current})));
  document.title = `${history.modified ? "• " : ""}${baseName()} | Mezzoforte`;
  $("page-info").textContent = `${pages.length} page${pages.length > 1 ? "s" : ""} · ${pages[0].width} × ${pages[0].height} mm`;
  const extra = pages.length > app.view.scene.musicPages ? [`Page ${pages.length} stays because it has text.`] : [];
  const issue = pages.flatMap(page => page.slots).find(isIssue);
  if (issue) extra.push(`Measure ${numberOf(issue.measure)} is ${issue.status === "overfull" ? "too full" : "incomplete"}.`);
  $("notes").setAttribute("aria-pressed", String(app.input.active));
  $("select").setAttribute("aria-pressed", String(app.tool === "select"));
  $("notice").textContent = [message, ...warnings.map(code => WARNINGS[code]), ...extra].filter(Boolean).join(" ");
  $("selection").textContent = describe();
}

const SIGN_NAMES = {dynamic: "Dynamic", direction: "Words", chord: "Chord symbol", tempo: "Tempo", slur: "Slur", crescendo: "Crescendo", diminuendo: "Diminuendo"};
const numberOf = id => measureContexts(app.document).find(context => context.id === id).number;
const SIGNS = {"-2": "𝄫", "-1": "♭", 0: "", 1: "♯", 2: "𝄪"};

// The chosen measures on a page, and again the staff that was clicked.
function placesOn(page) {
  if (!app.focus) return [];
  const ids = new Set(app.chosenMeasures), staves = new Set(app.chosenStaves);
  const columns = [...ids].map(id => page.slots.filter(slot => slot.measure === id && staves.has(slot.staff)).map(slot => slot.box)).filter(boxes => boxes.length);
  const own = staves.size > 1 ? page.slots.filter(slot => ids.has(slot.measure) && slot.staff === app.focus.staff).map(slot => slot.box) : [];
  return [...columns.map(union), ...own];
}

function describe() {
  const [first, ...more] = app.selection;
  if (app.tool === "text") return "Click where the text goes. Esc cancels.";
  if (app.tool === "notes") {
    const {measure, voice} = app.input.place;
    const {tuplet} = app.input;
    return `Writing voice ${voice}: ${durationName(app.input.duration)}${tuplet ? ` · ${tuplet.join(" in the time of ")} (${durationName(app.input.unit ?? app.input.base).replace(/half$/, "halve")}s)` : ""} · ${measure ? `measure ${numberOf(measure)}` : "new measure"}${app.input.slurFrom ? " · slur open, S ends it" : ""}`;
  }
  if (!first && app.focus) {
    const {measure, last} = app.focus, staves = staffList(app.document).length;
    return `${measure === last ? `Measure ${numberOf(measure)}` : `Measures ${numberOf(measure)} to ${numberOf(last)}`}${staves > 1 ? app.allStaves ? " · all staves" : " · one staff" : ""}`;
  }
  if (!first) return "Nothing selected";
  if (app.selectionKind === "sign") {
    if (more.length) return `${app.selection.length} signs selected`;
    const {type, value} = findSign(app.document, first);
    return `${SIGN_NAMES[type]}${value.text ? `: ${value.text}` : ""} · measure ${numberOf(placeOfSign(app.document, first).measure)}`;
  }
  const text = findItem(app.document, first);
  if (more.length) return `${text ? app.selection.length : eventIds(app.document, app.selection).length} ${text ? "texts" : "notes"} selected`;
  if (text) return `${TEXT_PRESETS[text.role].label}: ${text.text.split("\n")[0]}`;
  const {event: main, grace, context, track, note: single} = locate(app.document, first);
  const event = grace?.value ?? main;
  const pitches = (single ? [single] : event.notes ?? []).map(note => note.step + SIGNS[note.alter] + note.octave).join(" ");
  return `${grace ? "Grace note " : ""}${pitches || "Rest"} · ${event.dur ? durationName(event.dur) : "whole measure"} · measure ${context.number}${track.voice > 1 ? `, voice ${track.voice}` : ""}`;
}

// Copies of the scores that no file holds yet, where the browser keeps them.
function saveRecovery() {
  clearTimeout(recoveryTimer);
  if (!canRecover) return;
  for (const score of scores) {
    const {history, key} = score, wanted = history.modified ? history.document : null;
    if (score.kept === wanted) continue;
    if (!wanted) recovery.clear(key);
    else if (!recovery.write(key, wanted, score.name)) {
      if (!score.unkept) fail(`The browser cannot keep a recovery copy of "${nameOf(score)}". Save often.`);
      score.unkept = true;
      continue;
    }
    score.kept = wanted;
    score.unkept = false;
  }
}

const mayBeLost = score => score.history.modified && (!canRecover || score.unkept);

function changed() {
  if (shownDocument !== app.document) {
    shownDocument = app.document;
    if (current.laidOut !== shownDocument) Object.assign(current, {laidOut: shownDocument, scene: layoutDocument(shownDocument)});
    app.view.show(current.scene);
    const allowed = selectableIds(app.document);
    app.selection = app.selection.filter(id => allowed.has(id) || (musicIsOpen(app.document) && locate(app.document, id)));
    if (app.focus && !(["measure", "last", "anchor"].every(name => app.document.measures.some(({id}) => id === app.focus[name])) &&
      app.document.parts.some(part => part.staves.some(({id}) => id === app.focus.staff)))) app.focus = null;
    app.input.settle();
    app.drawSelection();
    panels();
  }
  showStatus();
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(saveRecovery, 400);
}

// ---- Open scores ----

// Ends what is being done in the current score and keeps how it is seen.
function leave() {
  $("pages").focus({preventScroll: true});       // ends any text being edited
  pointer.cancel();
  if (app.tool !== "select") app.setTool("select");
  const {scrollLeft, scrollTop} = $("pages");
  Object.assign(current, {selection: app.selection, focus: app.focus, zoom: app.view.zoom, scroll: [scrollLeft, scrollTop]});
}

function enter(score, notice = "") {
  current = score;
  shownDocument = null;      // two tabs may hold the same document
  message = notice;
  ({selection: app.selection, focus: app.focus} = score);
  changed();
  app.setZoom(score.zoom);
  $("pages").scrollTo(...score.scroll);
}

function choose(score, notice) {
  if (score === current) { if (notice) app.say(notice); return; }
  leave();
  enter(score, notice);
}

let scoresMade = 0;
function open(document, {fileName: opened = null, saved = true, notice = "", file = null, blank = false, key = `${Date.now()}-${++scoresMade}`} = {}) {
  const history = new History(document, {saved});
  const score = {key, history, name: opened, target: file, blank, selection: [], focus: null, zoom: app.view.zoom, scroll: [0, 0], kept: null};
  history.subscribe(changed);
  if (current) leave();
  // The blank page of the start gives its place.
  const at = current ? scores.indexOf(current) : 0, unused = Boolean(current?.blank && !current.history.modified && !current.history.undoLabel && !current.history.redoLabel);
  scores.splice(unused ? at : at + 1, unused ? 1 : 0, score);
  enter(score, notice);
}

const openBlank = () => open(createScore({template: "blank"}), {blank: true});

function close(score) {
  if (score.history.modified) {
    choose(score);
    if (!confirm(`"${nameOf(score)}" has changes that are not saved. Close it and lose them?`)) return false;
  }
  recovery.clear(score.key);
  const at = scores.indexOf(score);
  if (score === current) {
    leave();
    if (scores.length === 1) { score.blank = true; score.history = new History(app.document); openBlank(); return true; }
    enter(scores[at + 1] ?? scores[at - 1]);
  }
  scores.splice(at, 1);
  showStatus();
  return true;
}

// A copy of the score as it is now, with no file of its own.
const duplicate = score => {
  choose(score);
  open(app.document, {fileName: `${nameOf(score)} copy`, saved: false});
};

const chooseNext = step => choose(scores[(scores.indexOf(current) + step + scores.length) % scores.length]);
const byKey = key => scores.find(score => score.key === key);

const scoreMenu = score => [
  {label: "Save", keys: score === current ? "Ctrl+S" : undefined, run: () => { choose(score); save(); }},
  {label: "Duplicate", run: () => duplicate(score)},
  null,
  {label: "Close", run: () => close(score)},
  {label: "Close the others", enabled: scores.length > 1, run: () => { for (const other of scores.filter(item => item !== score)) if (!close(other)) return; }},
];
const showScores = createScoreTabs($("scores"), {choose: key => choose(byKey(key)), close: key => close(byKey(key)), add: () => start(),
  menu: (key, x, y) => showMenu(scoreMenu(byKey(key)), x, y)});

const fail = text => { message = text; showStatus(); };

async function findOpen(handle) {
  for (const score of scores) if (await score.target?.handle.isSameEntry(handle)) return score;
  return null;
}

// `handle` lets Save write to the same file. MusicXML is only imported: it
// is saved as a new file. Returns what went wrong, if anything.
async function openFile(file, handle = null) {
  try {
    const already = handle && await findOpen(handle);
    if (already) { choose(already, `"${nameOf(already)}" is open already.`); return null; }
    const {document: score, name: opened, missing, midi} = await readFile(file);
    if (midi && $("midi-dialog").open) return `"${file.name}" is not open: choose one MIDI file at a time.`;
    if (midi) midiWindow({midi, name: opened});
    else open(score, missing === null ? {fileName: opened, file: handle && {handle, modified: file.lastModified}}
      : {fileName: opened, saved: false, notice: missing.length ? `Imported without ${missing.join("; ")}.` : "Imported."});
    return null;
  } catch (error) { return `Cannot open "${file.name}": ${error.message}.`; }
}
// files: [[file, handle]], in the order of their tabs.
async function openFiles(files) {
  const problems = [];
  for (const [file, handle] of files) problems.push(await openFile(file, handle));
  if (problems.some(Boolean)) fail(problems.filter(Boolean).join(" "));
}

async function save(asNew = false) {
  if (saving) return;
  saving = true;
  const score = current, {document} = score.history;      // another tab may be chosen meanwhile
  try {
    const result = await saveFile(document, nameOf(score), asNew ? null : score.target,
      () => confirm("Another program has changed this file since it was opened or saved. Replace it?"));
    if (!result) return;
    Object.assign(score, result);
    message = "";
    score.history.markSaved(document);
  } catch (error) { fail(`Cannot save: ${error.message}`); }
  finally { saving = false; }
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
  page.scrollIntoView({block: item.anchor.v === "margin-top" ? "start" : "end", inline: "center"});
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
  const {event: main, grace, track} = locate(app.document, app.selection.at(-1)), current = grace?.value ?? main;
  const ids = app.document.measures.flatMap(({id}) => {
    return app.document.voices.find(voice => voice.measure === id && voice.staff === track.staff && voice.voice === track.voice)?.events ?? [];
  }).flatMap(soundsOf).map(event => event.id);
  const next = ids[ids.indexOf(current.id) + step];
  if (!next) return;
  app.select([next]);
  reveal(next);
}

// Keys for signs on the selected notes, or on the last one written.
const ARTICULATION_KEYS = {t: "trill", s: "staccato", v: "accent", n: "tenuto", o: "marcato"};
function signKey(event, key) {
  const ids = app.input.targets;
  const change = (label, make) => { app.attempt(() => app.commit(label, make(app.document, ids))); return true; };
  const span = type => change(type === "slur" ? "Slur" : "Hairpin", (score, wanted) => type === "slur" ? toggleSlur(score, wanted) : toggleHairpin(score, wanted, type));
  if (event.shiftKey && ARTICULATION_KEYS[key]) return change("Articulation", (score, wanted) => toggleArticulation(score, wanted, ARTICULATION_KEYS[key]));
  if (key === "<" || key === ">") return !app.input.active && span(key === "<" ? "crescendo" : "diminuendo");
  if (key === "/") { app.addGrace({slash: true}); return true; }
  if (event.shiftKey) return false;
  if (key === "s") { if (app.input.active) app.input.slur(); else span("slur"); return true; }
  if (key !== "l" && key !== "h") return false;
  const [id] = ids;
  if (!id) return false;
  app.writeSign(key === "l" ? "lyrics" : "chords", id);
  return true;
}

// ---- Clipboard ----

// The browser's own copy, cut and paste events need no permission, and also
// come from its menus. Text fields keep their usual behaviour.
const inField = event => Boolean(document.querySelector("dialog:modal") || event.target.closest?.("textarea, input:not([type=checkbox])"));

let copiedText = "";     // the last text copied here, in case the clipboard cannot be read

function copy(event) {
  if (inField(event) || pointer.active) return;
  const cut = event.type === "cut";
  const ids = app.selectionKind === "note" ? app.selection : [];
  const chosen = !app.selection.length && app.focus && !app.input.active;
  if (!ids.length && !chosen) {
    if (!getSelection().isCollapsed) return;      // words of the page
    fail(app.selectionKind ? "Only notes can be copied; their signs go along with them." : "Select the notes to copy first.");
    return;
  }
  event.preventDefault();
  if (!musicIsOpen(app.document)) { fail("The music layer is hidden or locked."); return; }
  const put = text => { copiedText = text; event.clipboardData.setData("text/plain", text); };
  if (chosen) { app.attempt(() => put(takeMeasures(cut))); return; }
  app.attempt(() => {
    const copied = copyNotes(app.document, ids);
    app.copied = null;
    put(serializeFragment(copied.fragment));
    if (cut) app.commit("Cut notes", cutNotes(app.document, copied));
    else app.say("Copied.");
  });
}

// Copies the chosen measures and returns the text for the clipboard. Cutting takes
// them out of the piece or, for one staff of several, empties them.
function takeMeasures(cut) {
  const ids = app.chosenMeasures, staves = app.chosenStaves, all = staves.length === staffList(app.document).length;
  const named = `${ids.length} measure${ids.length > 1 ? "s" : ""}`;
  const copy = all ? copyMeasures(app.document, ids) : null;
  const text = copy ? serializeMeasures(copy) : serializeFragment(copyStretch(app.document, ids, staves).fragment);
  app.copied = copy;
  if (!cut) app.say(`Copied ${named}${all ? "" : " of one staff"}.`);
  else if (!all) app.commit("Cut measures", clearMeasures(app.document, ids, staves));
  else {
    // The measure that takes their place is chosen next, to put them back there.
    const {staff} = app.focus, {measures} = app.document, next = measures[measures.findIndex(({id}) => id === ids.at(-1)) + 1];
    if (app.commit("Cut measures", deleteMeasures(app.document, ids)) && next) app.focusOn({measure: next.id, staff});
    app.say(`Cut ${named}.`);
  }
  return text;
}

// Chooses the measures that a command has written and shows the first one.
function showMeasures(ids, staff) {
  app.focusOn({measure: ids[0], staff});
  app.focusOn({measure: ids.at(-1), staff}, true);
  const index = app.view.scene.pages.findIndex(page => page.slots.some(slot => slot.measure === ids[0]));
  if (index >= 0) app.view.reveal(index, union(app.view.scene.pages[index].slots.filter(slot => slot.measure === ids[0]).map(slot => slot.box)));
}

// Puts copied measures between the others, before `before` or at the end.
app.insertCopied = (copy, before, staff = app.focus?.staff ?? staffList(app.document)[0].id) => app.attempt(() => {
  const {operations, ids} = insertMeasures(app.document, {before, staff}, copy);
  if (!app.commit("Insert measures", operations)) return;
  if (app.input.active) { app.refresh(); return; }
  showMeasures(ids, staff);
  app.say(`Inserted ${ids.length} measure${ids.length > 1 ? "s" : ""}.`);
});

// Where pasted notes go: the insertion point, the first selected note on the
// highest staff, or the start of the chosen measure.
function pastePlace() {
  const {document: score, input, focus} = app;
  if (input.active) return input.place;
  if (app.selectionKind === "note") {
    const found = eventIds(score, app.selection).map(id => locate(score, id));
    const staves = score.parts.flatMap(part => part.staves.map(staff => staff.id));
    const order = item => [item.context.index, item.onset[0] / item.onset[1]];
    const [first] = found.toSorted((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
    const staff = staves.find(id => found.some(item => item.track.staff === id));
    const voices = new Set(found.map(item => item.track.voice));
    return {measure: first.context.id, staff, onset: first.onset, ...(voices.size === 1 && {voice: first.track.voice})};
  }
  if (focus) return {measure: focus.measure, staff: focus.staff, onset: [0, 1]};
  return score.measures.length ? null : {measure: null, staff: score.parts[0].staves[0].id, onset: [0, 1]};
}

// Ctrl/Cmd+Shift+V pastes between the measures. The paste event does not tell the
// keys, and may not come at all: then what was copied in this window is used.
const PASTE_WAIT = 300;
const ONLY_MEASURES = "Only whole measures can go between the others. Click a measure, copy it, then try again.";
let between = null;
addEventListener("keydown", event => {
  if (!event.shiftKey || !(event.ctrlKey || event.metaKey) || event.code !== "KeyV" || event.repeat || inField(event) || pointer.active) return;
  clearTimeout(between);
  between = setTimeout(() => {
    between = null;
    const place = pastePlace();
    if (!musicIsOpen(app.document)) fail("The music layer is hidden or locked.");
    else if (app.copied) app.insertCopied(app.copied, place?.measure ?? null, place?.staff);
    else fail(ONLY_MEASURES);
  }, PASTE_WAIT);
});

function paste(event) {
  if (inField(event) || pointer.active) return;
  event.preventDefault();
  const insert = between !== null;
  clearTimeout(between);
  between = null;
  pasteText(event.clipboardData.getData("text/plain"), insert ? {before: pastePlace()?.measure ?? null} : null);
}

// The menu sends the same event as the keys to copy. To read, it has to ask the
// browser, which may ask the user the first time.
app.copyByMenu = type => { if (!document.execCommand(type)) fail("The browser did not copy. Use the keys."); };
app.pasteByMenu = async (insert = null) => {
  const score = app.document, text = await navigator.clipboard.readText().catch(() => copiedText);
  if (app.document === score) pasteText(text, insert);
};

// `insert`, {before}, puts whole measures between the others, null at the end.
function pasteText(text, insert) {
  if (!musicIsOpen(app.document)) { fail("The music layer is hidden or locked."); return; }
  app.attempt(() => {
    const copy = parseMeasures(text), place = pastePlace();
    if (insert) {
      if (copy) app.insertCopied(copy, insert.before, place?.staff);
      else fail(ONLY_MEASURES);
      return;
    }
    if (copy) {
      if (!place) { fail("Click the measure where the copied ones go."); return; }
      const {operations, ids} = overwriteMeasures(app.document, place, copy);
      if (app.commit("Paste measures", operations) && !app.input.active) showMeasures(ids, place.staff);
      return;
    }
    const fragment = parseFragment(text);
    if (!fragment) { fail("There are no copied notes to paste."); return; }
    if (!place) { fail("Select a note or click a measure first: the notes go there."); return; }
    const {operations, ids, next} = pasteNotes(app.document, place, fragment);
    const {input} = app;
    if (input.active) input.place = next;         // first: committing redraws it
    if (!app.commit("Paste notes", operations)) { if (input.active) input.place = place; return; }
    if (input.active) { app.refresh(); input.reveal(); } else if (ids.length) { app.select(ids); reveal(ids[0]); }
  });
}
for (const type of ["copy", "cut"]) addEventListener(type, copy);
addEventListener("paste", paste);

const reveal = id => app.view.scene.pages.forEach((page, i) => { for (const item of itemsOn(page, new Set([id]))) app.view.reveal(i, item.box); });

// Keys for selected notes. Returns whether the key was used.
function noteKey(event, key) {
  const digit = DURATIONS.find(([number]) => number === key);
  const {input} = app;
  if (event.altKey) {
    if (key !== "ArrowUp" && key !== "ArrowDown") return false;
    app.moveNotes({staff: key === "ArrowUp" ? -1 : 1});
    return true;
  }
  if (signKey(event, key)) return true;
  if (key === "v") app.moveNotes({voice: true});
  else if (digit) input.setBase(digit[1]);
  else if (/^[a-g]$/.test(key) && event.shiftKey) input.addLetter(key);
  else if (key === "t") input.tie();
  else if (key === ".") input.toggleDot();
  else if (key === "ArrowLeft") selectNeighbour(-1);
  else if (key === "ArrowRight") selectNeighbour(1);
  else if (key === "ArrowUp") input.pitch(event.shiftKey ? 7 : 1);
  else if (key === "ArrowDown") input.pitch(event.shiftKey ? -7 : -1);
  else if (key === "+" || key === "=") input.semitone(1);
  else if (key === "-") input.semitone(-1);
  else if (key === "q") input.respell();
  else return false;
  return true;
}

// scope: "selection" or "piece"
function openTranspose(scope) {
  const some = app.selectionKind === "note";
  $("transpose-scope").options[0].disabled = !some;
  $("transpose-scope").value = some ? scope : "piece";
  $("transpose-keys").disabled = $("transpose-scope").value !== "piece";
  $("transpose-dialog").showModal();
}

const commands = {
  notes() { app.setTool("notes"); $("pages").focus({preventScroll: true}); },
  select() { app.setTool("select"); $("pages").focus({preventScroll: true}); },
  new: () => start(),
  help: () => help(),
  keyboard: () => keyboard.connected ? stopKeyboard() : startKeyboard(),
  "toggle-palette": () => app.show("palette", !app.shown.palette),
  "toggle-properties": () => app.show("properties", !app.shown.properties),
  "zoom-in": () => zoomStep(1),
  "zoom-out": () => zoomStep(-1),
  "zoom-fit": () => app.setZoom("fit"),
  "zoom-page": () => app.setZoom("page"),
  "arrange-column": () => arrange("column"),
  "arrange-row": () => arrange("row"),
  "arrange-pairs": () => arrange("pairs"),
  perform: () => perform(app.view.scene.pages, pageInView()),
  async open() {
    if (!canWriteFiles()) { $("file").click(); return; }
    try {
      const handles = await pickFiles();
      await openFiles(await Promise.all(handles.map(async handle => [await handle.getFile(), handle])));
    } catch (error) { fail(`Cannot open the file: ${error.message}`); }
  },
  duplicate: () => duplicate(current),
  close: () => close(current),
  save: () => save(),
  "save-as": () => save(true),
  undo() { message = ""; current.history.undo(); },
  redo() { message = ""; current.history.redo(); },
  export() {
    const {parts} = app.document;
    const chosen = $("export-what").value;
    $("export-what").replaceChildren(new Option("Full score", "score"),
      ...(parts.length > 1 ? [new Option("Every part, one file each", "parts"), ...parts.map(part => new Option(partLabel(app.document, part.id), part.id))] : []));
    if ([...$("export-what").options].some(option => option.value === chosen)) $("export-what").value = chosen;
    showExportFields();
    $("export-dialog").showModal();
  },
  async print() { await loadFonts(); print(); },
};
for (const button of document.querySelectorAll("[data-command]"))
  button.addEventListener("click", () => commands[button.dataset.command]());

$("file").addEventListener("change", event => {
  const files = [...event.target.files];
  event.target.value = "";   // the same file can be opened again
  openFiles(files.map(file => [file, null]));
});
async function openSample(sample) {
  try {
    const response = await fetch(`samples/${sample}.mezzo`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const score = parseDocument(await response.text());
    open(score);
  } catch (error) { fail(`Cannot open the sample: ${error.message}`); }
}
$("zoom").addEventListener("change", event =>
  app.setZoom(Number(event.target.value) || event.target.value));
// Images are for single pages, and only PNG has a resolution.
function showExportFields() {
  const format = $("export-format").value;
  $("export-pages").disabled = !["png", "svg"].includes(format);
  $("export-dpi").disabled = format !== "png";
}
$("export-format").addEventListener("change", showExportFields);
$("export-cancel").addEventListener("click", () => $("export-dialog").close("cancel"));
$("export-dialog").addEventListener("close", async event => {
  if (event.target.returnValue !== "export") return;
  event.target.returnValue = "";
  const what = $("export-what").value;
  // The page in view is a page of the score: parts have pages of their own.
  const pages = $("export-pages").value === "all" || what !== "score" ? "all" : pageInView() + 1;
  try { app.say(await exportScore(app.document, baseName(), {what, format: $("export-format").value, pages, dpi: Number($("export-dpi").value)})); }
  catch (error) { fail(`Export failed: ${error.message}`); }
});
$("save-as").hidden = !canWriteFiles();

$("transpose-interval").replaceChildren(...INTERVALS.map(([label], i) => new Option(label, i)));
$("transpose-interval").value = "2";
$("transpose-scope").addEventListener("change", event => { $("transpose-keys").disabled = event.target.value !== "piece"; });
// Not a submit button: Enter in a field must not cancel.
$("transpose-cancel").addEventListener("click", () => $("transpose-dialog").close("cancel"));
$("transpose-dialog").addEventListener("close", event => {
  if (event.target.returnValue !== "transpose") return;
  event.target.returnValue = "";
  if (!musicIsOpen(app.document)) { fail("The music layer is hidden or locked."); return; }
  const [, steps, semitones] = INTERVALS[$("transpose-interval").value];
  const sign = $("transpose-direction").value === "up" ? 1 : -1;
  const piece = $("transpose-scope").value === "piece";
  app.attempt(() => app.commit("Transpose", transpose(app.document, piece ? null : app.selection,
    {steps: steps * sign, semitones: semitones * sign}, {keys: piece && $("transpose-keys").checked})));
  $("pages").focus({preventScroll: true});
});

// After a click in a panel the keys go back to the music. From the keyboard, the
// focus stays where it is.
let byPointer = false;
addEventListener("pointerdown", () => { byPointer = true; }, true);
addEventListener("keydown", () => { byPointer = false; }, true);
const backToMusic = event => {
  // A button that its own click took away leaves the focus on the body. A field
  // that the click opened keeps it.
  const {target} = event, used = document.activeElement;
  if (byPointer && (used === document.body || (used.matches("button, select, [type=checkbox]") && (used.contains(target) || target.contains(used))))) $("pages").focus({preventScroll: true});
};
for (const id of ["palette-groups", "palette", "properties"]) {
  $(id).addEventListener("click", event => { if (event.target.closest("button")) backToMusic(event); });
  $(id).addEventListener("change", backToMusic);
}

// The arrows choose the next measure; with Shift they choose more or fewer.
function stepMeasure(step, extend) {
  const {measures} = app.document, {measure, last, anchor, staff} = app.focus;
  const end = extend && anchor === last ? measure : last;
  const next = measures[measures.findIndex(({id}) => id === (extend || step > 0 ? end : measure)) + step];
  if (!next) return;
  app.focusOn({measure: next.id, staff}, extend);
  const index = app.view.scene.pages.findIndex(page => page.slots.some(slot => slot.measure === next.id));
  if (index >= 0) app.view.reveal(index, app.view.scene.pages[index].slots.find(slot => slot.measure === next.id && slot.staff === staff).box);
}

const ARROWS = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
addEventListener("keydown", event => {
  if (event.isComposing || document.querySelector("dialog:modal")) return;
  const field = event.target.closest?.("input, select, textarea");
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.metaKey) {
    if (event.altKey) return;
    const command = {s: event.shiftKey ? "save-as" : "save", o: "open", p: "print", z: event.shiftKey ? "redo" : "undo", y: "redo"}[key];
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
  if (event.altKey && ["PageDown", "PageUp"].includes(key)) { event.preventDefault(); chooseNext(key === "PageDown" ? 1 : -1); return; }
  if (app.tool === "notes") {
    if (signKey(event, key) || app.input.key(event, key)) event.preventDefault();
    return;
  }
  if (app.selectionKind === "note" && noteKey(event, key)) { event.preventDefault(); return; }
  if (event.altKey) {
    if (app.selectionKind !== "sign" || !["ArrowLeft", "ArrowRight"].includes(key)) return;
    event.preventDefault();
    app.moveEnds(event.shiftKey ? "from" : "to", key === "ArrowLeft" ? -1 : 1);
    return;
  }
  const onButton = event.target.closest?.("button, summary");
  const arrow = ARROWS[event.key];
  if (arrow && app.selection.length) nudge(...arrow.map(value => value * (app.selectionKind === "sign" ? event.shiftKey ? 1 : 0.25 : event.shiftKey ? 5 : 0.5)));
  else if (["Delete", "Backspace"].includes(event.key) && app.selection.length) app.deleteSelection();
  else if (["Delete", "Backspace"].includes(event.key) && app.focus)
    measureCommands(app).clear();
  else if (["ArrowLeft", "ArrowRight"].includes(event.key) && app.focus && !onButton) stepMeasure(event.key === "ArrowLeft" ? -1 : 1, event.shiftKey);
  else if (event.key === "Enter" && !onButton && app.selection.length === 1 && app.selectionKind !== "note") {
    const [id] = app.selection;
    if (app.selectionKind === "sign") { event.preventDefault(); app.writer.editSign(id); return; }
    const index = app.view.scene.pages.findIndex(page => itemsOn(page, new Set([id])).length);
    app.editText(findItem(app.document, id), index);
  } else if (key === "t") addText("free");
  else if (key === "n") commands.notes();
  else if (key === "?") commands.help();
  else if (["PageDown", "PageUp"].includes(key) && app.view.arrangement === "row") app.view.goTo(pageInView() + (key === "PageDown" ? 1 : -1));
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
  // The handles must be asked for at once, before anything else happens.
  const files = [...event.dataTransfer.items].filter(item => item.kind === "file").map(async item => {
    const file = item.getAsFile(), handle = canWriteFiles() ? item.getAsFileSystemHandle?.() : null;
    const found = await Promise.resolve(handle).catch(() => null);
    return [file, found?.kind === "file" ? found : null];
  });
  Promise.all(files).then(list => openFiles(list.filter(([file]) => file)));
});
addEventListener("pagehide", saveRecovery);
addEventListener("beforeunload", event => { if (scores.some(mayBeLost)) event.preventDefault(); });

// ---- MIDI keyboard ----

const isTyping = () => Boolean(document.querySelector("dialog:modal, .sign-editor, .text-editor")) || pointer.active || !$("perform").hidden;
const keyboard = new MidiKeyboard({
  press(keys, again) {
    if (isTyping()) return;
    if (!app.input.active) { app.say("Choose Write, then play the notes."); return; }
    app.input.enterKeys(keys, again);
  },
  rest() { if (app.input.active && !isTyping()) app.input.enterRest(); },
  changed: () => showKeyboard(),
});
function showKeyboard() {
  const {connected, names} = keyboard;
  $("keyboard").setAttribute("aria-pressed", String(connected && names.length > 0));
  $("keyboard").title = !connected ? "Write with a MIDI keyboard" : names.length ? `Writing with ${names.join(", ")}. Click to stop` : "Waiting for a MIDI keyboard. Click to stop";
  app.say(!connected ? "" : names.length ? `${names.join(", ")} is ready: choose Write and a duration, then play.` : "No MIDI keyboard yet. Connect it and it will be found.");
}
async function startKeyboard() {
  if (!MidiKeyboard.available) { fail("This browser cannot use MIDI keyboards. Chrome can."); return; }
  try { await keyboard.connect(); } catch { fail("The browser did not allow the use of MIDI keyboards. The setting is beside the address."); return; }
  showKeyboard();
  remember();
}
function stopKeyboard() {
  keyboard.disconnect();
  showKeyboard();
  remember();
}

const pageInView = () => {
  const area = $("pages").getBoundingClientRect();
  return app.view.nearestPage(area.left + area.width / 2, area.top + area.height / 2);
};
function arrange(arrangement) {
  app.view.arrange(arrangement);
  for (const name of ["column", "row", "pairs"]) $(`arrange-${name}`).setAttribute("aria-checked", String(name === arrangement));
  remember();
}
const perform = createPerform($("perform"), index => { app.view.goTo(index); $("pages").focus({preventScroll: true}); });
// Side by side, the wheel moves along the row unless the pages are taller than the window.
$("pages").addEventListener("wheel", event => {
  const area = $("pages");
  if (app.view.arrangement !== "row" || event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
    area.scrollHeight > area.clientHeight) return;
  event.preventDefault();
  area.scrollLeft += event.deltaY;
}, {passive: false});

// What this browser remembers of the panels and of the pages.
function remember() {
  try { localStorage.setItem("mezzoforte.panels", JSON.stringify({...app.shown, allStaves: app.allStaves, arrangement: app.view.arrangement, keyboard: keyboard.connected})); } catch { /* not essential */ }
}
const start = createStart($("start-dialog"), {create: score => open(score), open: () => commands.open(), sample: openSample});
const midiWindow = createMidiWindow($("midi-dialog"), ({document: score, name: opened, notice}) => open(score, {fileName: opened, saved: false, notice}));
const help = createHelp($("help"));
createMenus();
openBlank();
try {
  const {palette = true, properties: right = true, arrangement = "column", keyboard: wanted = false, allStaves = true} = JSON.parse(localStorage.getItem("mezzoforte.panels")) ?? {};
  app.show("palette", palette);
  app.show("properties", right);
  app.allStaves = allStaves !== false;
  if (["row", "pairs"].includes(arrangement)) arrange(arrangement);
  // Only where the browser does not have to ask again.
  if (wanted) navigator.permissions.query({name: "midi"}).then(({state}) => { if (state === "granted") startKeyboard(); }).catch(() => {});
} catch { /* the panels stay open */ }
preparePrinting(() => app.view.scene);
loadFonts().catch(() => {});
canRecover = await claimRecovery();
if (!canRecover) fail("Mezzoforte is open in another tab of the browser. This one does not keep recovery copies.");
else for (const {key, document, name, savedAt} of recovery.read())
  open(document, {fileName: name, saved: false, key, notice: `Restored the changes not saved on ${savedAt.toLocaleString("en-GB")}.`});
if (current.blank && !current.history.modified) start();
