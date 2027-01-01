// What the menu of the right button offers, by what is under the pointer. No
// browser access: `menus.js` shows it.
//
// An entry is {label, keys, run, enabled}; null is a line between groups.
import {clearMeasures, deleteMeasures} from "./measures.js";
import {locate} from "./notes.js";
import {findSign, setOffset, toggleSlur} from "./signs.js";
import {staffList} from "../model/music.js";

// Keys as the computer of the reader writes them.
export const keyNames = mac => keys => mac ? keys.replace("Ctrl+Shift+", "⇧⌘").replace("Ctrl+", "⌘").replace("Alt+", "⌥") : keys;

const clipboard = app => [
  {label: "Cut", keys: "Ctrl+X", run: () => app.copyByMenu("cut")},
  {label: "Copy", keys: "Ctrl+C", run: () => app.copyByMenu("copy")},
];

function noteEntries(app) {
  const ids = app.selection, several = staffList(app.document).length > 1;
  const {context, voice} = locate(app.document, ids[0]);
  return [
    ...clipboard(app),
    {label: "Paste from here", keys: "Ctrl+V", run: () => app.pasteByMenu()},
    null,
    {label: "Tie", keys: "T", run: () => app.input.tie()},
    {label: "Slur", keys: "S", run: () => app.attempt(() => app.commit("Slur", toggleSlur(app.document, ids)))},
    {label: "Other name, same sound", keys: "Q", run: () => app.input.respell()},
    null,
    {label: "Lyrics…", keys: "L", run: () => app.writeSign("lyrics", ids[0])},
    {label: "Chord symbol…", keys: "H", run: () => app.writeSign("chords", ids[0])},
    null,
    {label: "To the other voice", keys: "V", run: () => app.moveNotes({voice: true})},
    ...(several ? [{label: "To the staff above", keys: "Alt+↑", run: () => app.moveNotes({staff: -1})},
      {label: "To the staff below", keys: "Alt+↓", run: () => app.moveNotes({staff: 1})}] : []),
    {label: "Transpose…", run: () => app.transpose("selection")},
    null,
    {label: `Choose measure ${context.number}`, run: () => { app.focusOn({measure: context.id, staff: voice.staff}); app.openPalette("measures"); }},
    {label: "Delete", keys: "Delete", run: () => app.deleteSelection()},
  ];
}

// The commands of the chosen measures; the panel on the right has them too.
export function measureCommands(app) {
  const change = (label, make) => () => app.attempt(() => app.commit(label, make()));
  return {
    clear: change("Clear measures", () => clearMeasures(app.document, app.chosenMeasures, app.chosenStaves)),
    remove: change("Delete measures", () => deleteMeasures(app.document, app.chosenMeasures)),
    emptyBefore: () => app.insertEmpty(app.chosenMeasures[0]),
    emptyAfter: () => app.insertEmpty(app.afterChosen),
  };
}

function measureEntries(app) {
  const {clear, remove, emptyBefore, emptyAfter} = measureCommands(app), s = app.chosenMeasures.length > 1 ? "s" : "";
  return [
    ...clipboard(app),
    {label: "Paste over", keys: "Ctrl+V", run: () => app.pasteByMenu()},
    null,
    {label: "Insert copied before", keys: "Ctrl+Shift+V", run: () => app.pasteByMenu({before: app.chosenMeasures[0]})},
    {label: "Insert copied after", run: () => app.pasteByMenu({before: app.afterChosen})},
    {label: "Insert an empty measure before", run: emptyBefore},
    {label: "Insert an empty measure after", run: emptyAfter},
    null,
    {label: `Clear measure${s}`, keys: "Delete", run: clear},
    {label: `Delete measure${s}`, run: remove},
  ];
}

function signEntries(app) {
  const ids = app.selection, signs = ids.map(id => findSign(app.document, id)), [{value, type}] = signs;
  return [
    ...(ids.length === 1 && value.text !== undefined ? [{label: type === "tempo" ? "Edit the words…" : "Edit…", keys: "Enter", run: () => app.writer.editSign(ids[0])}] : []),
    {label: "Reset position", enabled: signs.some(sign => sign.value.offset),
      run: () => app.commit("Reset position", ids.flatMap(id => setOffset(app.document, id, {dx: 0, dy: 0})))},
    null,
    {label: "Delete", keys: "Delete", run: () => app.deleteSelection()},
  ];
}

const textEntries = (app, page) => [
  ...(app.selection.length === 1 ? [{label: "Edit…", keys: "Enter",
    run: () => app.editText(app.document.freeItems.find(item => item.id === app.selection[0]), page)}, null] : []),
  {label: "Delete", keys: "Delete", run: () => app.deleteSelection()},
];

const writingEntries = app => [
  {label: "Paste at the insertion point", keys: "Ctrl+V", run: () => app.pasteByMenu()},
  {label: "Insert copied measures before this one", keys: "Ctrl+Shift+V", run: () => app.pasteByMenu({before: app.input.place.measure})},
  null,
  {label: "Stop writing", keys: "Esc", run: () => app.setTool("select")},
];

// `at` is {page, x, y}: the index of the page and a place on it, in millimetres.
export function menuEntries(app, at) {
  if (app.input.active) return writingEntries(app);
  const own = {note: noteEntries, sign: signEntries, text: textEntries}[app.selectionKind];
  if (own) return own(app, at.page);
  if (app.focus) return measureEntries(app);
  return [{label: "Add text here…", run: () => app.addTextAt(at.page, at.x, at.y)}, null,
    {label: "Fit width", run: () => app.setZoom("fit")}, {label: "Fit whole page", run: () => app.setZoom("page")}];
}
