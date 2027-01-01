// The panel on the right: what is selected, the score, the page and the layers.
import {PAGE_SIZES, SYSTEM_LAYERS, TEXT_ROLES} from "../model/document.js";
import {staffList} from "../model/music.js";
import {addLayer, ENSEMBLES, ensembleOf, findItem, moveLayer, reanchor, removeLayer, setEnsemble, setItems, TEXT_PRESETS} from "./commands.js";
import {clearMeasures, deleteMeasures, insertMeasure} from "./measures.js";
import {eventIds, locate} from "./notes.js";
import {addInstrument, FAMILIES, isBracketed, moveInstrument, removeInstrument, toggleBracket} from "./instruments.js";
import {partLabel} from "./parts.js";
import {deleteSigns, findSign, setOffset, setSide, setSignText} from "./signs.js";
import {buttons, chooser, element, field, hint, section} from "./widgets.js";

const LAYER_NAMES = {background: "Background", staves: "Staves", music: "Music",
  annotations: "Annotations", text: "Text"};
const layerName = layer => layer.name ?? LAYER_NAMES[layer.id];

// Fields for the settings of the whole document.
function settings(app) {
  const setting = (...path) => ({
    get: () => path.reduce((node, key) => node[key], app.document),
    set: value => app.commit("Change page", [{op: "set", path, value}]),
  });
  const number = (label, path, limits) => field({label, kind: "number", step: 0.5, min: 0, ...setting(...path), ...limits});
  return {number};
}

function scoreSections(app) {
  const {number} = settings(app);
  return [
    instrumentsSection(app),
    section("Staves",
      number("Staff height (mm)", ["style", "staffHeight"], {min: 2, max: 40}),
      number("Between staves", ["style", "staffDistance"]),
      number("Between systems", ["style", "systemDistance"]),
      field({label: "Join empty measures in one rest", kind: "check", wide: true, get: () => Boolean(app.document.style.multiRests),
        set: value => app.commit("Join empty measures", [{op: "set", path: ["style", "multiRests"], value}])})),
    section("Whole piece", buttons("commands", [{content: "Transpose…", label: "Transpose the whole piece", run: () => app.transpose("piece"), enabled: () => app.document.voices.length > 0}])),
  ];
}

function pageSections(app) {
  const {number} = settings(app), noMusic = () => !app.document.measures.length;
  const sizeOf = ({width, height}) => Object.keys(PAGE_SIZES).find(name =>
    PAGE_SIZES[name][0] === Math.min(width, height) && PAGE_SIZES[name][1] === Math.max(width, height)) ?? "custom";
  const setSize = (width, height) => app.commit("Change page size", [
    {op: "set", path: ["page", "width"], value: width}, {op: "set", path: ["page", "height"], value: height}]);
  const page = () => app.document.page;
  const isLandscape = () => page().width > page().height;
  return [
    section("Page",
      field({label: "Size", kind: "select",
        options: () => [...Object.keys(PAGE_SIZES).map(name => [name, name]), ["custom", "Custom"]],
        get: () => sizeOf(page()),
        set: name => {
          if (name === "custom") return;   // typing a width or height makes a custom size
          const [short, long] = PAGE_SIZES[name];
          setSize(...(isLandscape() ? [long, short] : [short, long]));
        }}),
      field({label: "Orientation", kind: "select", options: () => [["portrait", "Portrait"], ["landscape", "Landscape"]],
        get: () => isLandscape() ? "landscape" : "portrait",
        set: value => { if ((value === "landscape") !== isLandscape()) setSize(page().height, page().width); }}),
      number("Width (mm)", ["page", "width"], {min: 50, max: 2000}),
      number("Height (mm)", ["page", "height"], {min: 50, max: 2000}),
      number("Top margin", ["page", "margins", "top"]), number("Bottom margin", ["page", "margins", "bottom"]),
      number("Left margin", ["page", "margins", "left"]), number("Right margin", ["page", "margins", "right"]),
      number("Below header", ["style", "headerGap"])),
    section("Before the first note",
      field({label: "Empty staves on the page", kind: "check", wide: true, enabled: noMusic, get: () => app.document.page.blankStaves !== false,
        set: value => app.commit("Change page", [value ? {op: "remove", path: ["page", "blankStaves"]} : {op: "set", path: ["page", "blankStaves"], value}])}),
      number("Blank pages", ["page", "blankPages"], {min: 1, max: 500, step: 1, enabled: noMusic})),
  ];
}

// The instruments, from the top of the score: names, order, brackets.
function instrumentsSection(app) {
  const {parts} = app.document, refreshers = [];
  const list = element("ul", {className: "instruments wide"});
  const current = id => app.document.parts.find(part => part.id === id);
  const named = (id, name, label) => {
    const input = element("input", {type: "text", maxLength: 60, title: label});
    input.setAttribute("aria-label", label);
    const get = () => current(id)?.[name] ?? "";
    input.addEventListener("change", () => {
      const value = input.value.trim();
      if (value !== get()) app.commit("Change part name", [{op: "set", path: ["parts", "#" + id, name], value}]);
      input.value = get();
    });
    refreshers.push(() => { if (input.value !== get()) input.value = get(); });
    return input;
  };
  parts.forEach(({id}, i) => {
    const label = partLabel(app.document, id);
    // The list is built again after a move: the focus stays on the same command.
    const change = (command, text, make) => () => {
      app.attempt(() => app.commit(text, make()));
      document.querySelector(`[data-part="${id}"] [data-instrument="${command}"]`)?.focus();
    };
    const button = (command, text, title, run, enabled = true) => {
      const node = element("button", {type: "button", textContent: text, title: `${title}: ${label}`, disabled: !enabled});
      node.setAttribute("aria-label", node.title);
      node.dataset.instrument = command;
      node.addEventListener("click", run);
      return node;
    };
    const last = i === parts.length - 1;
    const bracket = button("bracket", "[", "Bracket with the instrument below", change("bracket", "Change bracket", () => toggleBracket(app.document, id)), !last);
    refreshers.push(() => bracket.setAttribute("aria-pressed", String(isBracketed(app.document, id))));
    const row = element("li", {}, named(id, "name", `Name, instrument ${i + 1}`), named(id, "shortName", `Short name, instrument ${i + 1}`),
      button("up", "↑", "Move up", change("up", "Move instrument", () => moveInstrument(app.document, id, -1)), i > 0),
      button("down", "↓", "Move down", change("down", "Move instrument", () => moveInstrument(app.document, id, 1)), !last),
      bracket,
      button("remove", "×", "Remove", () => {
        const staves = new Set(current(id).staves.map(staff => staff.id)), hadMusic = app.document.voices.some(voice => staves.has(voice.staff));
        app.attempt(() => { if (app.commit("Remove instrument", removeInstrument(app.document, id)) && hadMusic) app.say(`${label} is gone with its music. Undo brings it back.`); });
      }, parts.length > 1));
    row.dataset.part = id;
    list.append(row);
  });
  const add = element("select", {id: "add-instrument"}, new Option("Add an instrument…", ""), ...Object.entries(FAMILIES).map(([family, items]) =>
    element("optgroup", {label: family}, ...items.map(([name], i) => new Option(name, `${family} ${i}`)))));
  add.setAttribute("aria-label", "Add an instrument");
  add.addEventListener("change", () => {
    const [family, i] = add.value.split(" ");
    add.value = "";
    if (family) app.attempt(() => app.commit("Add instrument", addInstrument(app.document, FAMILIES[family][i])));
  });
  return section("Instruments", {node: list, refresh() { for (const refresh of refreshers) refresh(); }},
    {node: element("div", {className: "field wide"}, add), refresh() {}},
    field({label: "Names beside the staves", kind: "select", wide: true,
      options: () => [["none", "Not shown"], ["first", "On the first system"], ["all", "On all systems, short after the first"]],
      get: () => app.document.style.partNames ?? "none",
      set: value => app.commit("Change part names", [{op: "set", path: ["style", "partNames"], value}])}),
    field({label: "Or start from an ensemble", kind: "select", wide: true,
      options: () => [...Object.entries(ENSEMBLES).map(([id, {label}]) => [id, label]), ...(ensembleOf(app.document) ? [] : [["custom", "Custom"]])],
      enabled: () => !app.document.voices.length,
      get: () => ensembleOf(app.document) ?? "custom",
      set: name => { if (name !== "custom") app.commit("Change ensemble", setEnsemble(app.document, name)); }}));
}

// Notes: commands that move them as they are. Their values are in the palette.
function noteSections(app) {
  const several = () => staffList(app.document).length > 1;
  const count = () => eventIds(app.document, app.selection).length;
  return [section(count() > 1 ? "Selected notes" : "Selected note",
    hint(() => app.describe()),
    buttons("commands", [
      {content: "Transpose…", label: "Transpose the selected notes", run: () => app.transpose("selection")},
      {content: "Other voice", label: "Move to the other voice (V)", run: () => app.moveNotes({voice: true})},
      {content: "Staff above", label: "Move to the staff above (Alt+↑)", run: () => app.moveNotes({staff: -1}), enabled: several},
      {content: "Staff below", label: "Move to the staff below (Alt+↓)", run: () => app.moveNotes({staff: 1}), enabled: several},
      {content: "Delete", label: "Turn into rests (Delete)", run: () => app.deleteSelection()},
    ]),
    hint(() => "Durations and accidentals are in the Notes palette, signs in Signs, words in Text."))];
}

function measureSections(app) {
  const ids = () => app.chosenMeasures, change = (label, make) => () => app.attempt(() => app.commit(label, make()));
  // The measure that comes after the chosen ones; null at the end.
  const after = () => { const {measures} = app.document; return measures[measures.findIndex(({id}) => id === ids().at(-1)) + 1]?.id ?? null; };
  const hasCopy = () => app.copied !== null;
  return [section("Chosen measures",
    hint(() => app.describe()),
    ...(staffList(app.document).length > 1 ? [field({label: "Staves", kind: "select", wide: true, options: () => [["all", "All"], ["one", "Only the one clicked"]],
      get: () => app.allStaves ? "all" : "one", set: value => app.chooseStaves(value === "all")})] : []),
    buttons("commands", [
      {content: "Clear", label: "Remove the notes and keep the measures (Delete)", run: change("Clear measures", () => clearMeasures(app.document, ids(), app.chosenStaves))},
      {content: "Delete", label: "Take the measures away, in all staves", run: change("Delete measures", () => deleteMeasures(app.document, ids()))},
    ]),
    hint(() => "Shift and a click choose more measures. Copy, cut and paste work as for notes.")),
  section("Insert",
    buttons("commands", [
      {content: "Copied before", label: "Insert the copied measures before the chosen ones (Ctrl/Cmd+Shift+V)", run: () => app.insertCopied(app.copied, ids()[0]), enabled: hasCopy},
      {content: "Copied after", label: "Insert the copied measures after the chosen ones", run: () => app.insertCopied(app.copied, after()), enabled: hasCopy},
      {content: "Empty before", label: "Insert an empty measure before the chosen ones", run: change("Insert measure", () => insertMeasure(app.document, ids()[0]))},
    ]),
    hint(() => "Clef, key, time, repeats and breaks are in the Measures palette."))];
}

const emptySections = app => [section(app.input.active ? "Writing" : "Nothing selected", hint(() => app.input.active ? app.describe()
  : "Click a note, a sign, a text or a measure to change it. Drag to select an area. To write, press N or choose Write."),
  ...(app.input.active ? [hint(() => "Esc or N goes back to Select.")] : []))];

const SIGN_TITLES = {dynamic: "Dynamic", direction: "Words", chord: "Chord symbol", tempo: "Tempo", slur: "Slur", crescendo: "Crescendo", diminuendo: "Diminuendo"};
function signSections(app) {
  const ids = () => app.selection.filter(id => findSign(app.document, id));
  const current = () => findSign(app.document, app.selection[0]);
  const {type, value} = current();
  const single = app.selection.length === 1;
  const offset = axis => ({get: () => current()?.value.offset?.[axis] ?? 0,
    set: next => app.commit("Move sign", setOffset(app.document, app.selection[0], {dx: 0, dy: 0, ...current().value.offset, [axis]: next}))});
  return [section(single ? SIGN_TITLES[type] : `${app.selection.length} signs`,
    ...(single && value.text !== undefined && type !== "tempo" ? [field({label: "Text", kind: "line", wide: true, maxLength: 200, get: () => current()?.value.text ?? "",
      set: text => app.commit("Change sign", setSignText(app.document, app.selection[0], text.trim()))})] : []),
    ...(single && type === "slur" ? [field({label: "Side", kind: "select", wide: true, options: () => [["", "Automatic"], ["up", "Above"], ["down", "Below"]],
      get: () => current()?.value.side ?? "", set: side => app.commit("Turn slur", setSide(app.document, app.selection[0], side || null))})] : []),
    ...(single ? [field({label: "Right by (spaces)", kind: "number", step: 0.25, ...offset("dx")}),
      field({label: "Down by (spaces)", kind: "number", step: 0.25, ...offset("dy")})] : []),
    ...(single && ["slur", "crescendo", "diminuendo"].includes(type) ? [buttons("ends", [
      {content: "← Start", label: "Start earlier (Alt+Shift+←)", run: () => app.moveEnds("from", -1)},
      {content: "Start →", label: "Start later (Alt+Shift+→)", run: () => app.moveEnds("from", 1)},
      {content: "← End", label: "End earlier (Alt+←)", run: () => app.moveEnds("to", -1)},
      {content: "End →", label: "End later (Alt+→)", run: () => app.moveEnds("to", 1)}])] : []),
    buttons("commands", [
      {content: "Reset position", label: "Back to the automatic position", enabled: () => ids().some(id => findSign(app.document, id).value.offset),
        run: () => app.commit("Reset position", ids().flatMap(id => setOffset(app.document, id, {dx: 0, dy: 0})))},
      {content: "Delete", label: "Delete (Delete)", run: () => app.commit("Delete sign", deleteSigns(app.document, ids()))}]))];
}

function textSections(app) {
  const items = () => app.selection.map(id => findItem(app.document, id)).filter(Boolean);
  const common = read => {
    const [first, ...rest] = items().map(read);
    return rest.every(value => value === first) ? first : undefined;
  };
  const property = (path, fallback) => ({
    get: () => common(item => path.reduce((node, key) => node[key], item) ?? fallback),
    set: value => app.commit("Change text", setItems(app.document, app.selection, path, value)),
  });
  const reference = (axis, options) => ({
    kind: "select", options: () => options, get: () => common(item => item.anchor[axis]),
    set: value => app.commit("Change anchor", reanchor(app.document, app.selection, {[axis]: value})),
  });
  const single = app.selection.length === 1;
  const text = property(["text"]);
  return [
    section(single ? "Text" : `${app.selection.length} texts`,
      ...(single ? [field({label: "Content", kind: "text", wide: true, get: text.get,
        set: value => value.trim() === "" ? app.deleteSelection() : text.set(value)})] : []),
      field({label: "Role", kind: "select", options: () => TEXT_ROLES.map(role => [role, TEXT_PRESETS[role].label]),
        ...property(["role"])}),
      field({label: "Size (pt)", kind: "number", min: 2, max: 400, step: 0.5, ...property(["font", "size"])}),
      field({label: "Bold", kind: "check", ...property(["font", "bold"], false)}),
      field({label: "Italic", kind: "check", ...property(["font", "italic"], false)})),
    section("Position",
      field({label: "Horizontal", ...reference("h", [["margin-left", "Left margin"], ["center", "Centre"], ["margin-right", "Right margin"]])}),
      field({label: "Vertical", ...reference("v", [["margin-top", "Top margin"], ["margin-bottom", "Bottom margin"]])}),
      field({label: "Right by (mm)", kind: "number", step: 0.5, ...property(["anchor", "dx"])}),
      field({label: "Down by (mm)", kind: "number", step: 0.5, ...property(["anchor", "dy"])}),
      field({label: "Shown on", kind: "select", ...property(["page"]),
        options: () => [...Array.from({length: app.view.scene.pages.length}, (_, i) => [String(i + 1), `Page ${i + 1}`]),
          ["all", "All pages"], ["all-but-first", "All but the first"]],
        get: () => { const page = common(item => item.page); return page === undefined ? page : String(page); },
        set: value => app.commit("Change page of text", setItems(app.document, app.selection, ["page"],
          /^\d+$/.test(value) ? Number(value) : value))}),
      field({label: "Layer", kind: "select", ...property(["layer"]),
        options: () => app.document.layers.filter(({id}) => !["staves", "music", "annotations"].includes(id))
          .map(layer => [layer.id, layerName(layer)])})),
  ];
}

// Shown over the pages in the order of the list: the first is the top one.
function layersSection(app) {
  const container = element("section", {id: "layers"});
  let shown = null, refreshers = [];
  const button = (text, label, run) => {
    const node = element("button", {type: "button", textContent: text, title: label});
    node.setAttribute("aria-label", label);
    node.addEventListener("click", run);
    return node;
  };
  function row(layer) {
    const {id} = layer;
    const current = () => app.document.layers.find(item => item.id === id);
    const name = layerName(layer);
    const toggle = (key, label, text) => {
      const node = button(text, `${label}: ${name}`, () =>
        app.commit("Change layer", [{op: "set", path: ["layers", "#" + id, key], value: !current()[key]}]));
      refreshers.push(() => node.setAttribute("aria-pressed", String(current()[key])));
      return node;
    };
    const move = (direction, text, label) => {
      const node = button(text, `${label}: ${name}`, () => {
        app.commit("Reorder layers", moveLayer(app.document, id, direction));
        // The row was rebuilt: keep the focus on the same command.
        container.querySelector(`[data-layer="${id}"] [data-move="${direction}"]`)?.focus();
      });
      node.dataset.move = direction;
      refreshers.push(() => { node.disabled = moveLayer(app.document, id, direction).length === 0; });
      return node;
    };
    const isUser = !SYSTEM_LAYERS.includes(id);
    const title = isUser ? element("input", {type: "text", value: name, maxLength: 100}) : element("span", {textContent: name});
    if (isUser) {
      title.setAttribute("aria-label", "Layer name");
      title.addEventListener("change", () => {
        if (title.value.trim()) app.commit("Rename layer", [{op: "set", path: ["layers", "#" + id, "name"], value: title.value.trim()}]);
        title.value = layerName(current());
      });
    }
    const isMusic = ["staves", "music", "annotations"].includes(id);
    const result = element("li", {}, title,
      toggle("visible", "Show on screen", "Show"), toggle("locked", "Lock", "Lock"), toggle("export", "Export and print", "Print"),
      element("span", {className: "order"}, ...(isMusic ? [] : [move(1, "↑", "Move up"), move(-1, "↓", "Move down")])),
      isUser ? button("×", `Delete layer: ${name}`, () => app.commit("Delete layer", removeLayer(app.document, id))) : element("span"));
    result.dataset.layer = id;
    return result;
  }
  const list = element("ul", {className: "layers"});
  container.replaceChildren(element("h2", {textContent: "Layers"}), list,
    button("Add layer", "Add layer", () => app.commit("Add layer", addLayer(app.document))));
  return {node: container, refresh() {
    const key = JSON.stringify(app.document.layers.map(layer => [layer.id, layer.name]));
    if (key !== shown) {
      shown = key;
      refreshers = [];
      list.replaceChildren(...app.document.layers.toReversed().map(row));   // the top layer comes first
    }
    for (const refresh of refreshers) refresh();
  }};
}

// [tab, content, label]
const TABS = [["selection", "Selection", "What is selected"], ["score", "Score", "Instruments and staves"],
  ["page", "Page", "Size and margins"], ["layers", "Layers", "What is shown, locked and printed"]];

export function createProperties(app, tabs, container) {
  let kind = null, sections = [];
  const mark = chooser(tabs, TABS, tab => { app.tab = tab; app.refresh(); });
  const wanted = () => {
    if (app.tab === "score") return [`score ${app.document.parts.map(part => part.id)}`, scoreSections];
    if (app.tab === "page") return ["page", pageSections];
    if (app.tab === "layers") return ["layers", () => [layersSection(app)]];
    const ids = app.selection.join();
    if (app.selectionKind === "text") return [`text ${ids}`, textSections];
    if (app.selectionKind === "sign") return [`sign ${ids}`, signSections];
    if (app.selectionKind === "note") return [`notes ${app.selection.length > 1}`, noteSections];
    return app.focus && !app.input.active ? [`measure ${staffList(app.document).length > 1}`, measureSections] : [`empty ${app.input.active}`, emptySections];
  };
  return () => {
    mark(app.tab);
    if (!app.shown.properties) return;
    const [next, make] = wanted();
    if (next !== kind) {
      kind = next;
      sections = make(app);
      container.replaceChildren(...sections.map(item => item.node));
    }
    for (const item of sections) item.refresh();
  };
}
