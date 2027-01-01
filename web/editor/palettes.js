// The panel on the left: what can be written, in four groups. A button acts on
// the selected notes or, while writing, on the last one.
import {fraction} from "../model/fraction.js";
import {ARTICULATIONS, ORNAMENTS} from "../model/document.js";
import {clefFinder, measureContexts, staffList} from "../model/music.js";
import {dynamicSign} from "../layout/music/marks.js";
import {articulationGlyph} from "../layout/music/shapes.js";
import {glyph, line} from "../layout/scene.js";
import {TEXT_PRESETS} from "./commands.js";
import {addMeasures, parseEnding, rebar, setBarline, setBreak, setClef, setEnding, setKey, setLength, setRepeatEnd, setRepeatStart, setTime}
  from "./measures.js";
import {DURATIONS, TUPLETS} from "./note-input.js";
import {locate} from "./notes.js";
import {DYNAMICS, fingeringOf, markOf, setFingering, setMark, setOnNotes, setTempo, tempoOf, toggleArticulation, toggleHairpin, toggleSlur}
  from "./signs.js";
import {buttons, chooser, field, hint, noteIcon, section, symbol} from "./widgets.js";

// ---- Notes ----

function noteSections(app) {
  const {input} = app;
  const notes = () => input.targets.flatMap(id => {
    const found = locate(app.document, id);
    return found?.note ? [found.note] : (found?.grace?.value ?? found?.event)?.notes ?? [];
  });
  const alterIs = alter => () => notes().some(note => note.alter === alter);
  const hasNotes = () => notes().length > 0;
  // With nothing selected, a duration is the start of writing.
  const duration = base => () => {
    if (!input.active && app.selectionKind !== "note") app.setTool("notes");
    input.setBase(base);
  };
  return [
    section("Duration",
      buttons("durations", DURATIONS.toReversed().map(([key, base, name]) => ({content: noteIcon(base), label: `${name} (${key})`,
        run: duration(base), pressed: () => input.base.join() === base.join()}))),
      buttons("three", [
        {content: "Dot", label: "Dotted (.)", run: () => input.toggleDot(), pressed: () => input.dots > 0},
        {content: "Rest", label: input.active ? "Clicks write rests; 0 writes one" : "Turn into a rest (Delete)", pressed: () => input.active && input.rest,
          run: () => { if (input.active) { input.rest = !input.rest; app.refresh(); } else app.deleteSelection(); }, enabled: () => input.active || hasNotes()},
        {content: "Tie", label: input.active ? "Tie the last note to a new one (T)" : "Tie to the next note, or untie (T)", run: () => input.tie(), enabled: hasNotes},
      ])),
    section("Accidental", buttons("three signs", [
      {content: "♭", label: "Flat", run: () => input.alter(-1), pressed: alterIs(-1), enabled: hasNotes},
      {content: "♮", label: "Natural", run: () => input.alter(0), pressed: alterIs(0), enabled: hasNotes},
      {content: "♯", label: "Sharp", run: () => input.alter(1), pressed: alterIs(1), enabled: hasNotes}]),
      buttons("two", [{content: "C♯ ↔ D♭", label: "Same sound, other name (Q)", run: () => input.respell(), enabled: hasNotes}])),
    section("Voice", buttons("two", [1, 2].map(voice => ({content: `Voice ${voice}`, label: `Write in voice ${voice} (V changes voice)`,
      run: () => input.setVoice(voice), pressed: () => input.active && input.place.voice === voice, enabled: () => input.active})))),
    section("Tuplet", buttons("three", TUPLETS.map(([tuplet, name]) => ({content: String(tuplet[0]),
      label: `${name}: ${tuplet[0]} in the time of ${tuplet[1]}${tuplet[0] === 3 ? " (U)" : ""}`,
      run: () => input.setTuplet(input.tuplet?.join() === tuplet.join() ? null : tuplet), pressed: () => input.active && input.tuplet?.join() === tuplet.join(), enabled: () => input.active})))),
    section("Grace note", buttons("three", [
      {content: "Short", label: "Short grace note, with a stroke, before the note (/)", run: () => app.addGrace({slash: true}), enabled: hasNotes},
      {content: "Long", label: "Grace note without a stroke, before the note", run: () => app.addGrace({}), enabled: hasNotes},
      {content: "After", label: "Grace note after the note, such as the end of a trill", run: () => app.addGrace({list: "after", dur: [1, 16]}), enabled: hasNotes}])),
  ];
}

// ---- Signs ----

const SIGN_KEYS = {staccato: "Shift+S", tenuto: "Shift+N", accent: "Shift+V", marcato: "Shift+O", trill: "Shift+T"};
const capital = text => text[0].toUpperCase() + text.slice(1).replace("-", " ");

function signSections(app) {
  const targets = () => app.input.targets.filter(id => locate(app.document, id));
  const events = () => targets().map(id => locate(app.document, id).event);
  const change = (label, make) => app.attempt(() => app.commit(label, make()));
  const some = () => targets().length > 0;
  const hasNotes = () => events().some(event => event.notes);
  const one = () => new Set(events().map(event => event.id)).size === 1;
  const span = (type, label) => () => change(label, () => type === "slur" ? toggleSlur(app.document, targets()) : toggleHairpin(app.document, targets(), type));
  const mark = (type, id) => id ? markOf(app.document, type, id)?.text : undefined;
  const signs = names => buttons("articulations", names.map(name => ({
      content: symbol([glyph(articulationGlyph(name), 0, 0, 1)], 2.6, names === ORNAMENTS ? 3.1 : 2.6), label: capital(name) + (SIGN_KEYS[name] ? ` (${SIGN_KEYS[name]})` : ""),
      run: () => change("Articulation", () => toggleArticulation(app.document, targets(), name)),
      pressed: () => events().some(event => event.articulations?.includes(name)), enabled: some})));
  const every = (field, value) => () => change(value === true ? "Trill line" : "Tremolo", () =>
    setOnNotes(app.document, targets(), field, events().every(event => event[field] === value) ? null : value));
  return [
    hint(() => some() ? "" : "Select notes, or write one, then choose a sign."),
    section("Articulation", signs(ARTICULATIONS.filter(name => !ORNAMENTS.includes(name)))),
    section("Dynamics",
    buttons("dynamics", DYNAMICS.map(name => {
      const items = dynamicSign(name, 0, 0);
      return {content: symbol(items, 2.8, 4.6), label: `Dynamic ${name}`, enabled: some,
        run: () => change("Dynamic", () => setMark(app.document, "dynamic", targets()[0], mark("dynamic", targets()[0]) === name ? null : name)),
        pressed: () => mark("dynamic", targets()[0]) === name};
    })),
      buttons("two", [
        {content: symbol([line(0, 0, 4, -0.7, 0.16), line(0, 0, 4, 0.7, 0.16)], 2, 5), label: "Crescendo, under the selected notes (<)", run: span("crescendo", "Hairpin"), enabled: () => some() && !app.input.active},
        {content: symbol([line(0, -0.7, 4, 0, 0.16), line(0, 0.7, 4, 0, 0.16)], 2, 5), label: "Diminuendo, under the selected notes (>)", run: span("diminuendo", "Hairpin"), enabled: () => some() && !app.input.active}])),
    section("Slur", buttons("two", [
      {content: "Slur", label: app.input.active ? "Start a slur at the last note, or end it there (S)" : "Slur from the first selected note to the last, or remove it (S)",
        run: () => app.input.active ? app.input.slur() : span("slur", "Slur")(), enabled: some, pressed: () => Boolean(app.input.active && app.input.slurFrom)}])),
    section("Ornament", signs(ORNAMENTS),
      buttons("two", [{content: "Trill line", label: "Wavy line to the end of the note", enabled: hasNotes, pressed: () => events().some(event => event.trillLine), run: every("trillLine", true)}])),
    section("Tremolo", buttons("articulations", [1, 2, 3, 4].map(strokes => ({content: symbol([glyph(`tremolo${strokes}`, 0, 0, 1)], 3.2),
      label: `Tremolo in ${["eighths", "sixteenths", "32nds", "64ths"][strokes - 1]}`, enabled: hasNotes,
      pressed: () => events().some(event => event.tremolo === strokes), run: every("tremolo", strokes)})))),
    section("Fingering",
      field({label: "Lowest note first", kind: "line", wide: true, maxLength: 30, enabled: () => one() && Boolean(events()[0].notes),
      get: () => one() ? fingeringOf(app.document, targets()[0]) : "",
      set: value => change("Fingering", () => setFingering(app.document, targets()[0], value))})),
  ];
}

// ---- Text ----

function textSections(app) {
  const targets = () => app.input.targets.filter(id => locate(app.document, id));
  const some = () => targets().length > 0;
  const write = kind => () => app.writeSign(kind, targets()[0]);
  const page = role => ({content: TEXT_PRESETS[role].label, label: `Add or edit the ${TEXT_PRESETS[role].label.toLowerCase()}`, run: () => app.addText(role)});
  const place = placeOf(app);
  return [
    section("On the page", buttons("two", [...["title", "subtitle", "composer", "lyricist", "copyright"].map(page),
      {content: "Free text", label: "Free text, where you click (T)", run: () => app.addText("free")}])),
    section("On the notes", hint(() => some() ? "" : "Select the note where the words start."),
      buttons("two", [
        {content: "Lyrics", label: "Write lyrics from this note on (L)", run: write("lyrics"), enabled: some},
        {content: "Chords", label: "Write chord symbols from this note on (H)", run: write("chords"), enabled: some},
        {content: "Words", label: "Write words for the player, such as dolce or rit.", run: write("words"), enabled: some}])),
    ...(place.ready() ? [section("Tempo", ...tempoFields(app, place))] : [section("Tempo", hint(() => "Click a measure, or select a note in it."))]),
  ];
}

// ---- Measures ----

const BEATS = {"1/2": "Half", "3/8": "Dotted quarter", "1/4": "Quarter", "3/16": "Dotted eighth", "1/8": "Eighth", "3/4": "Dotted half"};
export const TIMES = ["2/4", "3/4", "4/4", "5/4", "2/2", "3/2", "3/8", "5/8", "6/8", "7/8", "9/8", "12/8"];
export const MAJORS = ["C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯"];
export const MINORS = ["A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯", "G♯", "D♯", "A♯"];
const CLEFS = {G2: "Treble", F4: "Bass", C3: "Alto", C4: "Tenor", percussion: "Percussion"};
export const pair = text => text.split("/").map(Number);


// The measure that the palette is about.
function placeOf(app) {
  // The measure under discussion: it may vanish between two refreshes.
  const context = () => {
    const contexts = measureContexts(app.document);
    return contexts.find(item => item.id === app.currentPlace?.measure) ?? contexts.at(-1);
  };
  const staff = () => app.currentPlace?.staff ?? staffList(app.document)[0].id;
  // A clef may change at a selected note or at the insertion point.
  const clefPlace = () => ({measure: id(), staff: staff(), onset: (app.currentPlace?.measure && app.currentPlace.onset) || [0, 1]});
  // An ending may take several measures: all those with selected notes.
  const chosen = () => app.selectionKind === "note" ? [...new Set(app.selection.map(item => locate(app.document, item)?.context.id).filter(Boolean))] : app.chosenMeasures.length > 1 && !app.input.active ? app.chosenMeasures : [id()];
  const id = () => context().id;
  const change = (label, make) => app.attempt(() => app.commit(label, make()));
  const withCurrent = (names, current) => (names.includes(current) ? names : [...names, current]).map(name => [name, name]);
  const ready = () => app.document.measures.length > 0 && Boolean(app.input.active || app.currentPlace?.measure);
  return {context, staff, clefPlace, chosen, id, change, ready};
}

function tempoFields(app, {id, change}) {
  return [
    field({label: "Tempo words", kind: "line", wide: true, maxLength: 200, get: () => tempoOf(app.document, id())?.text ?? "",
      set: value => change("Change tempo", () => setTempo(app.document, id(), {text: value.trim() || null}))}),
    field({label: "Beat", kind: "select", options: () => {
      const own = tempoOf(app.document, id())?.beat?.join("/");
      return [["", "None"], ...Object.entries(BEATS), ...(own && !BEATS[own] ? [[own, own]] : [])];
    }, get: () => tempoOf(app.document, id())?.beat?.join("/") ?? "",
      set: value => change("Change tempo", () => setTempo(app.document, id(), {beat: value ? pair(value) : null}))}),
    field({label: "Beats per minute", kind: "number", min: 1, max: 1000, step: 1, get: () => tempoOf(app.document, id())?.bpm ?? "",
      set: value => change("Change tempo", () => setTempo(app.document, id(), {bpm: value}))}),
  ];
}

function measureSections(app) {
  const place = placeOf(app), {context, staff, clefPlace, chosen, id, change} = place;
  const withCurrent = (names, current) => (names.includes(current) ? names : [...names, current]).map(name => [name, name]);
  const add = section("Add", buttons("two", [{content: "4 measures at the end", label: "Add 4 measures at the end", run: () => change("Add measures", () => addMeasures(app.document, 4))}]));
  if (!place.ready()) return [hint(() => "Click a measure beside its notes, or select a note in it. Its clef, key, time and repeats appear here."), add];
  return [
    hint(() => `Measure ${context().number}${chosen().length > 1 ? ". Of the chosen measures, it is the first: only Ending changes them all." : ""}`),
    section("Clef, key and time",
    field({label: "Clef from here on", kind: "select", wide: true, options: () => Object.entries(CLEFS),
      get: () => { const {measure, onset} = clefPlace(); return clefFinder(app.document).at(measure, staff(), onset); },
      set: value => change("Change clef", () => setClef(app.document, clefPlace(), value))}),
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
        return [["full", "Full"], ...(own && !short.some(name => sameValue(pair(name), measure.length)) ? [own, ...short] : short).map(name => [name, name])];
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
    ),
    section("Repeats and barline",
    field({label: "Repeat starts here", kind: "check", wide: true, get: () => Boolean(context().measure.repeatStart),
      set: value => change("Change repeat", () => setRepeatStart(app.document, id(), value))}),
    field({label: "Repeat ends", kind: "select",
      options: () => {
        const times = context().measure.repeatEnd;
        return [["", "No"], ...[...new Set([2, 3, 4, 5, 6, times ?? 2])].map(value => [String(value), value === 2 ? "Yes" : `Played ${value} times`])];
      },
      get: () => String(context().measure.repeatEnd ?? ""), set: value => change("Change repeat", () => setRepeatEnd(app.document, id(), Number(value) || null))}),
    field({label: "Ending", placeholder: "1, 2", kind: "line", maxLength: 20, get: () => context().measure.ending?.join(", ") ?? "",
      set: value => change("Change ending", () => setEnding(app.document, chosen(), parseEnding(value)))}),
    field({label: "Barline after", kind: "select", wide: true,
      options: () => [["auto", "Automatic"], ["single", "Single"], ["double", "Double"], ["final", "Final"]],
      get: () => context().measure.barline ?? "auto", set: value => change("Change barline", () => setBarline(app.document, id(), value))}),
    ),
    section("Break",
    field({label: "After this measure", kind: "select", wide: true,
      options: () => [["", "Automatic break"], ["system", "New system"], ["page", "New page"]],
      get: () => context().measure.break ?? "", set: value => change("Change break", () => setBreak(app.document, id(), value || null))}),
    ),
    add,
  ];
}
const sameValue = ([a, b], [c, d]) => a * d === b * c;

// [group, content, label]
const GROUPS = [
  ["notes", () => noteIcon([1, 8]), "Notes: durations, accidentals, voices, tuplets", noteSections],
  ["signs", () => symbol(dynamicSign("f", 0, 0), 2.6, 2.6), "Signs: articulations, dynamics, slurs, ornaments", signSections],
  ["text", () => "T", "Text: titles, lyrics, chords, tempo", textSections],
  ["measures", () => symbol([glyph("gClef", 0, 0, 1)], 7.4, 4), "Measures: clef, key, time, repeats, breaks", measureSections],
];

export function createPalettes(app, rail, container) {
  let kind = null, sections = [];
  // A click on the open group closes the panel, which gives room to the page.
  const mark = chooser(rail, GROUPS.map(([id, content, label]) => [id, content(), label]), group => {
    if (app.palette === group && app.shown.palette) app.show("palette", false);
    else app.openPalette(group);
  });
  return () => {
    mark(app.shown.palette ? app.palette : null);
    if (!app.shown.palette) return;
    const [, , , make] = GROUPS.find(([id]) => id === app.palette);
    const next = [app.palette, app.input.active, placeOf(app).ready()].join();
    if (next !== kind) {
      kind = next;
      sections = make(app);
      container.replaceChildren(...sections.map(item => item.node));
    }
    for (const item of sections) item.refresh();
  };
}
