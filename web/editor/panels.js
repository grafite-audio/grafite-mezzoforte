// The side panel: properties of the selection or of the page, and layers.
// Fields are built once for each kind of selection and then refreshed in
// place, so keyboard focus survives every change.
import {fraction} from "../model/fraction.js";
import {ARTICULATIONS, ORNAMENTS, PAGE_SIZES, SYSTEM_LAYERS, TEXT_ROLES} from "../model/document.js";
import {clefFinder, measureContexts, staffList} from "../model/music.js";
import {planEvent} from "../layout/music/cells.js";
import {dynamicSign} from "../layout/music/marks.js";
import {articulationGlyph, boxOf, boxOfAll, drawEvents} from "../layout/music/shapes.js";
import {glyph} from "../layout/scene.js";
import {draw, treeToElement} from "../render/svg.js";
import {addLayer, ENSEMBLES, ensembleOf, findItem, moveLayer, reanchor, removeLayer, setEnsemble,
  setItems, TEXT_PRESETS} from "./commands.js";
import {DURATIONS, TUPLETS} from "./note-input.js";
import {deleteSigns, DYNAMICS, findSign, fingeringOf, markOf, setFingering, setMark, setOffset, setOnNotes, setSide, setSignText, setTempo,
  tempoOf, toggleArticulation, toggleHairpin, toggleSlur} from "./signs.js";
import {addMeasures, clearMeasure, deleteMeasure, insertMeasure, parseEnding, rebar, setBarline, setBreak, setClef, setEnding, setKey,
  setLength, setRepeatEnd, setRepeatStart, setTime} from "./measures.js";
import {locate} from "./notes.js";

const LAYER_NAMES = {background: "Background", staves: "Staves", music: "Music",
  annotations: "Annotations", text: "Text"};
export const layerName = layer => layer.name ?? LAYER_NAMES[layer.id];

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

// kind: number, text, line, check or select. get() returns undefined for a mix of values.
function field({label, kind, options, get, set, enabled = () => true, wide = false, ...limits}) {
  const input = kind === "select" ? element("select") : kind === "text" ? element("textarea", {rows: 3})
    : element("input", {type: {check: "checkbox", line: "text"}[kind] ?? "number", ...limits});
  let shown;
  const refresh = () => {
    const value = get();
    input.disabled = !enabled();
    if (kind === "check") {
      input.checked = value === true;
      input.indeterminate = value === undefined;
      return;
    }
    if (kind === "select") {
      const choices = options();
      const key = JSON.stringify([choices, value === undefined]);
      if (key !== shown) {
        shown = key;
        const mixed = value === undefined ? [element("option", {value: "", textContent: "Mixed", disabled: true})] : [];
        input.replaceChildren(...mixed, ...choices.map(([id, text]) => element("option", {value: id, textContent: text})));
      }
      input.value = value ?? "";
      return;
    }
    const text = value === undefined ? "" : String(value);
    if (input.value !== text) input.value = text;
    if (kind === "number") input.placeholder = value === undefined ? "Mixed" : "";
  };
  input.addEventListener("change", () => {
    if (kind === "check") set(input.checked);
    else if (kind !== "number") set(input.value);
    else if (input.value !== "" && Number.isFinite(input.valueAsNumber)) set(input.valueAsNumber);
    refresh();   // an unusable value goes back to the last good one
  });
  const className = `field${kind === "check" ? " check" : ""}${wide ? " wide" : ""}`;
  return {node: element("label", {className}, element("span", {textContent: label}), input), refresh};
}

const section = (title, ...fields) => ({
  node: element("section", {}, element("h2", {textContent: title}),
    element("div", {className: "fields"}, ...fields.map(item => item.node))),
  refresh() { for (const item of fields) item.refresh(); },
});

function pageSections(app) {
  const setting = (...path) => ({
    get: () => path.reduce((node, key) => node[key], app.document),
    set: value => app.commit("Change page", [{op: "set", path, value}]),
  });
  const number = (label, path, limits) => field({label, kind: "number", step: 0.5, min: 0, ...setting(...path), ...limits});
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
      number("Blank pages", ["page", "blankPages"], {min: 1, max: 500, step: 1, enabled: () => !app.document.measures.length})),
    section("Staves",
      field({label: "Ensemble", kind: "select", wide: true,
        options: () => [...Object.entries(ENSEMBLES).map(([id, {label}]) => [id, label]),
          ...(ensembleOf(app.document) ? [] : [["custom", "Custom"]])],
        enabled: () => !app.document.voices.length,
        get: () => ensembleOf(app.document) ?? "custom",
        set: name => { if (name !== "custom") app.commit("Change ensemble", setEnsemble(app.document, name)); }}),
      number("Staff height (mm)", ["style", "staffHeight"], {min: 2, max: 40}),
      number("Between staves", ["style", "staffDistance"]),
      number("Between systems", ["style", "systemDistance"]),
      number("Below header", ["style", "headerGap"]),
      field({label: "Join empty measures in one rest", kind: "check", wide: true, get: () => Boolean(app.document.style.multiRests),
        set: value => app.commit("Join empty measures", [{op: "set", path: ["style", "multiRests"], value}])})),
  ];
}

// Names beside the staves. The fields follow the parts of the score.
function namesSection(app) {
  const named = part => (field, label, value = "") => {
    const get = () => app.document.parts.find(({id}) => id === part)?.[field] ?? value;
    return {label, kind: "line", maxLength: 60, get, set: next => {
      if (next !== get()) app.commit("Change part name", [{op: "set", path: ["parts", "#" + part, field], value: next.trim()}]);
    }};
  };
  return section("Instrument names",
    field({label: "Show", kind: "select", wide: true,
      options: () => [["none", "Not shown"], ["first", "On the first system"], ["all", "On all systems, short after the first"]],
      get: () => app.document.style.partNames ?? "none",
      set: value => app.commit("Change part names", [{op: "set", path: ["style", "partNames"], value}])}),
    ...app.document.parts.flatMap(({id}, i) => {
      const number = app.document.parts.length > 1 ? ` ${i + 1}` : "";
      return [field(named(id)("name", `Name${number}`)), field(named(id)("shortName", `Short name${number}`))];
    }));
}

const icon = (items, [x, y, w, h], size, width = size) => treeToElement({tag: "svg", children: items.map(item => draw(item, false)),
  attributes: {class: "icon", "aria-hidden": "true",
    viewBox: `${x + w / 2 - width / 2} ${y + h / 2 - size / 2} ${width} ${size}`}}, document);

function noteIcon(base, rest = false) {
  const notes = rest ? [] : [{position: 1}];
  const flags = rest ? 0 : Math.max(0, Math.log2(base[1] / base[0]) - 2);
  const event = {id: "", base, dots: 0, notes, flags, stem: base[1] > 1 && !rest ? "up" : null, beam: null};
  const [drawing] = drawEvents([{event, plan: planEvent(event), x: 0}]);
  const [x, y, w, h] = drawing.box;
  const size = Math.max(4.6, h);
  return icon([drawing], [x, y, w, h], size, 2.8);
}

// Buttons that show a state. Each entry is {content, label, run, pressed, enabled}.
function buttons(className, entries) {
  const nodes = entries.map(({content, label, run}) => {
    const node = element("button", {type: "button", title: label}, content);
    node.setAttribute("aria-label", label);
    node.addEventListener("click", run);
    return node;
  });
  return {node: element("div", {className: `buttons wide ${className}`}, ...nodes), refresh() {
    entries.forEach(({pressed, enabled}, i) => {
      if (pressed) nodes[i].setAttribute("aria-pressed", String(pressed()));
      if (enabled) nodes[i].disabled = !enabled();
    });
  }};
}

function noteSection(app) {
  const {input} = app;
  const notes = () => input.targets.flatMap(id => {
    const found = locate(app.document, id);
    return found?.note ? [found.note] : (found?.grace?.value ?? found?.event)?.notes ?? [];
  });
  const alterIs = alter => () => notes().some(note => note.alter === alter);
  const hasNotes = () => notes().length > 0;
  return section(input.active ? "Write notes" : "Notes",
    ...(input.active ? [buttons("voices", [1, 2].map(voice => ({content: `Voice ${voice}`,
      label: `Write in voice ${voice} (V changes voice)`, run: () => input.setVoice(voice), pressed: () => input.place.voice === voice})))] : []),
    buttons("durations", DURATIONS.map(([key, base, name]) => ({content: noteIcon(base), label: `${name} (${key})`,
      run: () => input.setBase(base), pressed: () => input.base.join() === base.join()}))),
    buttons("signs", [
      {content: "Dot", label: "Dotted (.)", run: () => input.toggleDot(), pressed: () => input.dots > 0},
      input.active
        ? {content: "Rest", label: "Clicks write rests; 0 writes one", run: () => { input.rest = !input.rest; app.refresh(); }, pressed: () => input.rest}
        : {content: "Rest", label: "Turn into a rest (Delete)", run: () => app.deleteSelection(), enabled: hasNotes},
      {content: "Tie", label: input.active ? "Tie the last note to a new one (T)" : "Tie to the next note, or untie (T)", run: () => input.tie(), enabled: hasNotes},
      {content: "♭", label: "Flat", run: () => input.alter(-1), pressed: alterIs(-1), enabled: hasNotes},
      {content: "♮", label: "Natural", run: () => input.alter(0), pressed: alterIs(0), enabled: hasNotes},
      {content: "♯", label: "Sharp", run: () => input.alter(1), pressed: alterIs(1), enabled: hasNotes},
    ]),
    ...(input.active ? [] : [buttons("commands", [
      {content: "Other voice", label: "Move to the other voice (V)", run: () => app.moveNotes({voice: true}), enabled: hasNotes},
      {content: "Staff above", label: "Move to the staff above (Alt+↑)", run: () => app.moveNotes({staff: -1}), enabled: () => hasNotes() && staffList(app.document).length > 1},
      {content: "Staff below", label: "Move to the staff below (Alt+↓)", run: () => app.moveNotes({staff: 1}), enabled: () => hasNotes() && staffList(app.document).length > 1},
    ])]),
    ...(input.active ? [field({label: "Tuplet (U for triplets)", kind: "select", wide: true,
      options: () => [["", "None"], ...TUPLETS.map(([[count, normal], name]) => [`${count}/${normal}`, `${name}: ${count} in the time of ${normal}`])],
      get: () => input.tuplet?.join("/") ?? "", set: value => input.setTuplet(value ? pair(value) : null)})] : []));
}

const SIGN_KEYS = {staccato: "Shift+S", tenuto: "Shift+N", accent: "Shift+V", marcato: "Shift+O", trill: "Shift+T"};
const capital = text => text[0].toUpperCase() + text.slice(1).replace("-", " ");
const inPlace = item => [[item], boxOf(item)];

function signsSection(app) {
  const targets = () => app.input.targets.filter(id => locate(app.document, id));
  const events = () => targets().map(id => locate(app.document, id).event);
  const change = (label, make) => app.attempt(() => app.commit(label, make()));
  const some = () => targets().length > 0;
  const hasNotes = () => events().some(event => event.notes);
  const one = () => new Set(events().map(event => event.id)).size === 1;
  const span = (type, label) => () => change(label, () => type === "slur" ? toggleSlur(app.document, targets()) : toggleHairpin(app.document, targets(), type));
  const mark = (type, id) => id ? markOf(app.document, type, id)?.text : undefined;
  return section("Signs",
    ...[ARTICULATIONS.filter(name => !ORNAMENTS.includes(name)), ORNAMENTS].map(names => buttons("articulations", names.map(name => ({
      content: icon(...inPlace(glyph(articulationGlyph(name), 0, 0, 1)), 2.6, names === ORNAMENTS ? 3.1 : 2.6), label: capital(name) + (SIGN_KEYS[name] ? ` (${SIGN_KEYS[name]})` : ""),
      run: () => change("Articulation", () => toggleArticulation(app.document, targets(), name)),
      pressed: () => events().some(event => event.articulations?.includes(name)), enabled: some})))),
    buttons("graces", [
      {content: "Grace", label: "Short grace note, with a stroke, before the note (/)", run: () => app.addGrace({slash: true}), enabled: hasNotes},
      {content: "Long grace", label: "Grace note without a stroke, before the note", run: () => app.addGrace({}), enabled: hasNotes},
      {content: "After", label: "Grace note after the note, such as the end of a trill", run: () => app.addGrace({list: "after", dur: [1, 16]}), enabled: hasNotes},
      {content: "Trill line", label: "Wavy line to the end of the note", enabled: hasNotes, pressed: () => events().some(event => event.trillLine),
        run: () => change("Trill line", () => setOnNotes(app.document, targets(), "trillLine", events().every(event => event.trillLine) ? null : true))}]),
    field({label: "Tremolo", kind: "select", wide: true, enabled: hasNotes,
      options: () => [["", "None"], ...["eighths", "sixteenths", "32nds", "64ths"].map((name, i) => [String(i + 1), `${i + 1} stroke${i ? "s" : ""}: ${name}`])],
      get: () => String(events()[0]?.tremolo ?? ""), set: value => change("Tremolo", () => setOnNotes(app.document, targets(), "tremolo", value ? Number(value) : null))}),
    buttons("dynamics", DYNAMICS.map(name => {
      const items = dynamicSign(name, 0, 0);
      return {content: icon(items, boxOfAll(items), 2.8, 4.6), label: `Dynamic ${name}`, enabled: some,
        run: () => change("Dynamic", () => setMark(app.document, "dynamic", targets()[0], mark("dynamic", targets()[0]) === name ? null : name)),
        pressed: () => mark("dynamic", targets()[0]) === name};
    })),
    buttons("spans", [
      {content: "Slur", label: app.input.active ? "Start a slur at the last note, or end it there (S)" : "Slur from the first selected note to the last, or remove it (S)",
        run: () => app.input.active ? app.input.slur() : span("slur", "Slur")(), enabled: some, pressed: () => Boolean(app.input.active && app.input.slurFrom)},
      ...(app.input.active ? [] : [
        {content: "Crescendo", label: "Hairpin that opens, under the selected notes (<)", run: span("crescendo", "Hairpin"), enabled: some},
        {content: "Diminuendo", label: "Hairpin that closes, under the selected notes (>)", run: span("diminuendo", "Hairpin"), enabled: some}]),
      {content: "Lyrics", label: "Write lyrics from this note on (L)", run: () => app.writeSign("lyrics", targets()[0]), enabled: some},
      {content: "Chords", label: "Write chord symbols from this note on (H)", run: () => app.writeSign("chords", targets()[0]), enabled: some},
      {content: "Words", label: "Write words for the player, such as dolce or rit.", run: () => app.writeSign("words", targets()[0]), enabled: some},
    ]),
    field({label: "Fingering, lowest note first", kind: "line", wide: true, maxLength: 30, enabled: () => one() && Boolean(events()[0].notes),
      get: () => one() ? fingeringOf(app.document, targets()[0]) : "",
      set: value => change("Fingering", () => setFingering(app.document, targets()[0], value))}));
}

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

const BEATS = {"1/2": "Half", "3/8": "Dotted quarter", "1/4": "Quarter", "3/16": "Dotted eighth", "1/8": "Eighth", "3/4": "Dotted half"};
const TIMES = ["2/4", "3/4", "4/4", "5/4", "2/2", "3/2", "3/8", "5/8", "6/8", "7/8", "9/8", "12/8"];
const MAJORS = ["C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯"];
const MINORS = ["A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯", "G♯", "D♯", "A♯"];
const CLEFS = {G2: "Treble", F4: "Bass", C3: "Alto", C4: "Tenor", percussion: "Percussion"};
const pair = text => text.split("/").map(Number);

function measureSection(app) {
  // The measure under discussion: it may vanish between two refreshes.
  const context = () => {
    const contexts = measureContexts(app.document);
    return contexts.find(item => item.id === app.currentPlace?.measure) ?? contexts.at(-1);
  };
  const staff = () => app.currentPlace?.staff ?? staffList(app.document)[0].id;
  // A clef may change at a selected note or at the insertion point.
  const clefPlace = () => ({measure: id(), staff: staff(), onset: (app.currentPlace?.measure && app.currentPlace.onset) || [0, 1]});
  // An ending may take several measures: all those with selected notes.
  const chosen = () => app.selectionKind === "note" ? [...new Set(app.selection.map(item => locate(app.document, item)?.context.id).filter(Boolean))] : [id()];
  const id = () => context().id;
  const change = (label, make) => app.attempt(() => app.commit(label, make()));
  const withCurrent = (names, current) => (names.includes(current) ? names : [...names, current]).map(name => [name, name]);
  const title = element("h2");
  const body = section("",
    field({label: "Time signature", kind: "select", options: () => withCurrent(TIMES, context().time.join("/")),
      get: () => context().time.join("/"), set: value => {
        const time = pair(value);
        let problem = null;
        app.attempt(() => {
          let operations;
          // Music that cannot flow into the new measures stays where it is.
          try { operations = rebar(app.document, id(), time); }
          catch (error) { problem = error.message; operations = setTime(app.document, id(), time); }
          if (app.commit("Change time signature", operations) && problem) app.fail(`The notes stay in their measures: ${problem}.`);
        });
      }}),
    field({label: "Length", kind: "select",
      options: () => {
        const {time: [beats, unit], measure} = context();
        const short = Array.from({length: beats - 1}, (_, i) => `${i + 1}/${unit}`);
        const own = measure.length?.join("/");
        return [["full", "Full measure"], ...(own && !short.some(name => sameValue(pair(name), measure.length)) ? [own, ...short] : short).map(name => [name, name])];
      },
      get: () => {
        const {time: [beats, unit], measure} = context();
        if (!measure.length) return "full";
        const n = Array.from({length: beats - 1}, (_, i) => i + 1).find(count => sameValue([count, unit], measure.length));
        return n ? `${n}/${unit}` : measure.length.join("/");
      },
      set: value => change("Change measure length", () => setLength(app.document, id(), value === "full" ? null : fraction(...pair(value))))}),
    field({label: "Key signature", kind: "select", wide: true, options: () => MAJORS.map((major, i) => [String(i - 7), `${major} major, ${MINORS[i]} minor`]),
      get: () => String(context().key), set: value => change("Change key signature", () => setKey(id(), Number(value)))}),
    field({label: "Barline after", kind: "select",
      options: () => [["auto", "Automatic"], ["single", "Single"], ["double", "Double"], ["final", "Final"]],
      get: () => context().measure.barline ?? "auto", set: value => change("Change barline", () => setBarline(app.document, id(), value))}),
    field({label: "Clef from here on", kind: "select", options: () => Object.entries(CLEFS),
      get: () => { const {measure, onset} = clefPlace(); return clefFinder(app.document).at(measure, staff(), onset); },
      set: value => change("Change clef", () => setClef(app.document, clefPlace(), value))}),
    field({label: "Repeat starts here", kind: "check", wide: true, get: () => Boolean(context().measure.repeatStart),
      set: value => change("Change repeat", () => setRepeatStart(app.document, id(), value))}),
    field({label: "Repeat ends here", kind: "select",
      options: () => {
        const times = context().measure.repeatEnd;
        return [["", "No"], ...[...new Set([2, 3, 4, 5, 6, times ?? 2])].map(value => [String(value), value === 2 ? "Yes" : `Played ${value} times`])];
      },
      get: () => String(context().measure.repeatEnd ?? ""), set: value => change("Change repeat", () => setRepeatEnd(app.document, id(), Number(value) || null))}),
    field({label: "Ending, as 1 or 1, 2", kind: "line", maxLength: 20, get: () => context().measure.ending?.join(", ") ?? "",
      set: value => change("Change ending", () => setEnding(app.document, chosen(), parseEnding(value)))}),
    field({label: "After this measure", kind: "select", wide: true,
      options: () => [["", "Automatic break"], ["system", "New system"], ["page", "New page"]],
      get: () => context().measure.break ?? "", set: value => change("Change break", () => setBreak(app.document, id(), value || null))}),
    field({label: "Tempo words", kind: "line", wide: true, maxLength: 200, get: () => tempoOf(app.document, id())?.text ?? "",
      set: value => change("Change tempo", () => setTempo(app.document, id(), {text: value.trim() || null}))}),
    field({label: "Beat", kind: "select", options: () => {
      const own = tempoOf(app.document, id())?.beat?.join("/");
      return [["", "None"], ...Object.entries(BEATS), ...(own && !BEATS[own] ? [[own, own]] : [])];
    }, get: () => tempoOf(app.document, id())?.beat?.join("/") ?? "",
      set: value => change("Change tempo", () => setTempo(app.document, id(), {beat: value ? pair(value) : null}))}),
    field({label: "Beats per minute", kind: "number", min: 1, max: 1000, step: 1, get: () => tempoOf(app.document, id())?.bpm ?? "",
      set: value => change("Change tempo", () => setTempo(app.document, id(), {bpm: value}))}),
    buttons("commands", [
      {content: "Insert before", label: "Insert a measure before this one", run: () => change("Insert measure", () => insertMeasure(app.document, id()))},
      {content: "Clear", label: "Remove the notes of this staff", run: () => change("Clear measure", () => clearMeasure(app.document, id(), staff()))},
      {content: "Delete", label: "Delete this measure in all staves", run: () => change("Delete measure", () => deleteMeasure(app.document, id()))},
      {content: "Add 4 at the end", label: "Add 4 measures at the end", run: () => change("Add measures", () => addMeasures(app.document, 4))},
    ]));
  body.node.querySelector("h2").replaceWith(title);
  return {node: body.node, refresh() {
    if (!app.document.measures.length) { body.node.hidden = true; return; }
    body.node.hidden = false;
    title.textContent = `Measure ${context().number}`;
    body.refresh();
  }};
}
const sameValue = ([a, b], [c, d]) => a * d === b * c;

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

// Two tabs: what is selected or being written, and the page, which stays
// within reach whatever else is going on.
export function createProperties(app, container) {
  let kind = null, sections = [];
  const tab = (label, showPage) => {
    const node = element("button", {type: "button", textContent: label});
    node.setAttribute("role", "tab");
    node.addEventListener("click", () => { app.showPage = showPage; app.refresh(); });
    return node;
  };
  const contextTab = tab("", false), pageTab = tab("Page", true);
  const tabs = element("div", {className: "tabs"}, contextTab, pageTab);
  tabs.setAttribute("role", "tablist");
  const body = element("div", {className: "properties"});
  body.setAttribute("role", "tabpanel");
  container.replaceChildren(tabs, body);
  return () => {
    const [first] = app.selection;
    const context = app.input.active ? "Writing" : !first ? (app.focus ? "Measure" : null)
      : {text: "Text", sign: "Sign", note: "Notes"}[app.selectionKind];
    const showPage = app.showPage || !context;
    contextTab.textContent = context ?? "Selection";
    contextTab.disabled = !context;
    contextTab.setAttribute("aria-selected", String(!showPage));
    pageTab.setAttribute("aria-selected", String(showPage));
    const wanted = showPage ? `Page ${app.document.parts.map(part => part.id)}`
      : context === "Text" || context === "Sign" ? app.selection.join() : context;
    if (wanted !== kind) {
      kind = wanted;
      sections = showPage ? [...pageSections(app), namesSection(app)] : context === "Sign" ? signSections(app) : context === "Text" ? textSections(app)
        : context === "Measure" ? [measureSection(app)] : [noteSection(app), signsSection(app), measureSection(app)];
      body.replaceChildren(...sections.map(item => item.node));
    }
    for (const item of sections) item.refresh();
  };
}

export function createLayers(app, container) {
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
  return () => {
    const key = JSON.stringify(app.document.layers.map(layer => [layer.id, layer.name]));
    if (key !== shown) {
      shown = key;
      refreshers = [];
      list.replaceChildren(...app.document.layers.toReversed().map(row));   // the top layer comes first
    }
    for (const refresh of refreshers) refresh();
  };
}
