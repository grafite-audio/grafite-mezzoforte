// Reads MusicXML, partwise, into a document. What Mezzoforte cannot hold is
// left out and named, so that the user knows what to check.
import {ARTICULATIONS, createDocument, GRACES, validateDocument} from "../model/document.js";
import {add, compare, fraction, multiply, notated, subtract} from "../model/fraction.js";
import {noteDurations, restDurations, timeLength} from "../model/music.js";
import {newText} from "../editor/commands.js";
import {writeChord} from "./chords.js";
import {parseXml} from "./xml.js";

const ZERO = [0, 1];
const VALUES = {long: [2, 1], breve: [2, 1], whole: [1, 1], half: [1, 2], quarter: [1, 4], eighth: [1, 8], "16th": [1, 16], "32nd": [1, 32],
  "64th": [1, 64], "128th": [1, 128], "256th": [1, 256]};
const CLEFS = {G2: "G2", F4: "F4", C3: "C3", C4: "C4"};
const SIGNS = {staccato: "staccato", tenuto: "tenuto", accent: "accent", "strong-accent": "marcato"};
const ORNAMENTS = {"trill-mark": "trill", "inverted-mordent": "short-trill", mordent: "mordent", turn: "turn", "delayed-turn": "turn", "inverted-turn": "inverted-turn"};
const diatonicOf = ({notes: [first] = []}) => first && [first.step, first.octave];
const BARLINES = {"light-light": "double", "light-heavy": "final", "heavy-light": "double", "heavy-heavy": "final", heavy: "final"};
// Notations that are read, or that change nothing on the page.
const KNOWN = new Set(["tied", "slur", "tuplet", "articulations", "ornaments", "fermata", "technical", "accidental-mark", "footnote", "level"]);
const longer = (a, b) => compare(a, b) > 0 ? a : b;
const dotsOf = (value, count) => Array.from({length: count}).reduce(([total, part]) => {
  const half = multiply(part, [1, 2]);
  return [add(total, half), half];
}, [value, value])[0];

// The clef of a <clef> element, and whether it is only close to it.
function readClef(element) {
  const sign = element.value("sign") ?? "G", line = element.number("line") ?? {G: 2, F: 4, C: 3}[sign];
  if (sign === "percussion") return ["percussion", true];
  const name = CLEFS[sign + line];
  return [name ?? {F: "F4", C: "C3"}[sign] ?? "G2", Boolean(name) && !element.number("clef-octave-change")];
}

// Which staves of which part a document has, and the raw events, measure by measure.
export function readMusicXml(source) {
  const root = parseXml(source);
  if (root.name === "score-timewise") throw new Error("is a timewise score; save it as partwise first");
  if (root.name !== "score-partwise") throw new Error("is not a MusicXML score");
  const software = root.find("identification/encoding")?.all("software").map(item => item.text).join(" ") ?? "";
  const ours = software.includes("Mezzoforte"), missing = new Set();
  const document = createDocument();
  const counters = {};
  const id = prefix => `${prefix}${counters[prefix] = (counters[prefix] ?? 0) + 1}`;

  const partElements = root.all("part").filter(part => part.all("measure").length);
  if (!partElements.length) throw new Error("has no music");
  const count = Math.max(...partElements.map(part => part.all("measure").length));
  readPage(root, document);
  readParts(root, document, partElements, id);
  const staffIds = document.parts.map(part => part.staves.map(staff => staff.id));

  // Signatures, barlines and lengths belong to all parts: the first that
  // gives one decides.
  const measures = Array.from({length: count}, () => ({id: id("m")}));
  const contents = measures.map(() => ZERO), implicit = new Set();
  const tracks = new Map();     // "measure staff voice" -> events with onsets
  const clefs = [], marks = [], hairpins = [], ties = [], slurs = [];
  const times = new Map(), keys = new Map();
  const everyEvent = [];

  partElements.forEach((part, partIndex) => {
    const staves = staffIds[partIndex];
    let divisions = 1, transposed = false;
    const voices = new Map();       // voices of each staff, in order of appearance
    const openTies = new Map(), openSlurs = new Map(), openWedges = new Map(), openTuplets = new Map(), openTrills = new Map();
    let openEnding = null;
    part.all("measure").forEach((element, index) => {
      const measure = measures[index];
      let cursor = ZERO, previous = null, lastStart = ZERO, lastGrace = null;
      const graces = new Map();     // "measure staff voice" -> grace notes that wait for a note
      const time = value => fraction(Math.round(value), 1);
      const length = value => value ? multiply(time(value), fraction(1, Math.round(4 * divisions))) : ZERO;
      const staffOf = item => staves[Math.min(staves.length, Math.max(1, item.number("staff") ?? 1)) - 1];
      const at = item => { const moment = add(cursor, length(item.number("offset") ?? 0)); return moment[0] < 0 ? ZERO : moment; };
      if (element.attributes.implicit === "yes") implicit.add(index);
      for (const item of element.children) {
        if (item.name === "attributes") readAttributes(item);
        else if (item.name === "backup") { cursor = subtract(cursor, length(item.number("duration") ?? 0)); if (cursor[0] < 0) cursor = ZERO; }
        else if (item.name === "forward") cursor = add(cursor, length(item.number("duration") ?? 0));
        else if (item.name === "note") readNote(item);
        else if (item.name === "direction") readDirection(item);
        else if (item.name === "harmony") readHarmony(item);
        else if (item.name === "barline") readBarline(item);
        else if (item.name === "print" && ours && index) {
          if (item.attributes["new-page"] === "yes") measures[index - 1].break = "page";
          else if (item.attributes["new-system"] === "yes") measures[index - 1].break = "system";
        } else if (item.name === "sound" && item.attributes.tempo) addTempo(cursor, {bpm: Number(item.attributes.tempo), beat: null});
        contents[index] = longer(contents[index], cursor);
      }
      for (const key of [...graces.keys()]) placeGraces(key, tracks.get(key)?.items.at(-1));
      // An ending without its own end covers this measure too.
      if (openEnding) { measure.ending ??= openEnding.numbers; if (openEnding.last) openEnding = null; }

      function readAttributes(item) {
        divisions = item.number("divisions") || divisions;
        const key = item.find("key");
        if (key?.has("fifths")) {
          const fifths = Math.max(-7, Math.min(7, Math.round(key.number("fifths") ?? 0)));
          if (!keys.has(index)) keys.set(index, fifths);
          else if (keys.get(index) !== fifths) missing.add("different key signatures at the same time");
        } else if (key) missing.add("non-traditional key signatures");
        const signature = item.find("time");
        if (signature?.has("beats")) {
          const beats = signature.value("beats").split("+").reduce((total, value) => total + Number(value), 0), unit = signature.number("beat-type");
          if (signature.all("beats").length > 1 || signature.value("beats").includes("+")) missing.add("groups inside time signatures");
          if (Number.isInteger(beats) && beats >= 1 && beats <= 99 && [1, 2, 4, 8, 16, 32, 64].includes(unit)) { if (!times.has(index)) times.set(index, [beats, unit]); }
          else missing.add("unusual time signatures");
        } else if (signature) missing.add("music without a time signature");
        for (const clef of item.all("clef")) {
          const [name, exact] = readClef(clef);
          if (!exact) missing.add("clefs with an octave sign, on unusual lines or for tablature");
          const staff = staves[Math.min(staves.length, Math.max(1, Number(clef.attributes.number ?? 1))) - 1];
          clefs.push({measure: index, staff, onset: cursor, clef: name});
        }
        if (item.has("transpose") && !transposed) { transposed = true; missing.add("the transposition of instruments, which keep their written notes"); }
        if (item.has("measure-style/multiple-rest")) document.style.multiRests = true;
        if (item.has("measure-style/slash") || item.has("measure-style/measure-repeat")) missing.add("slashes and measure repeats");
      }

      function readNote(item) {
        if (item.has("grace")) { readGrace(item); return; }
        lastGrace = null;
        if (item.has("cue")) missing.add("the small size of cue notes");
        const chord = item.has("chord") && previous;
        const lasts = length(item.number("duration") ?? 0);
        const start = chord ? lastStart : cursor;
        if (!chord) { lastStart = cursor; cursor = add(cursor, lasts); }
        const pitch = readPitch(item);
        if (chord) { if (pitch) addNote(previous, pitch, item); return; }
        const staff = staffOf(item);
        const name = item.value("voice") ?? "1";
        if (!voices.has(staff)) voices.set(staff, []);
        const known = voices.get(staff);
        if (!known.includes(name)) known.push(name);
        const key = `${index} ${staff} ${name}`;
        if (!tracks.has(key)) tracks.set(key, {index, staff, name, items: []});
        const {items} = tracks.get(key), last = items.at(-1);
        const event = {id: id("e"), onset: start, lasts, staff, voice: name, measure: index, order: everyEvent.length};
        if (item.find("rest")?.attributes.measure === "yes" || (item.has("rest") && !item.has("type") && !item.has("time-modification") && start[0] === 0 && !notated(lasts))) {
          previous = event;
          placeGraces(key, last);
          return;      // silence needs no event
        }
        // The value that is written, unless it does not agree with the time it takes.
        const modification = item.find("time-modification");
        const ratio = modification ? fraction(modification.number("normal-notes") || 1, modification.number("actual-notes") || 1) : null;
        const type = VALUES[item.value("type")], written = type && dotsOf(type, Math.min(3, item.all("dot").length));
        const sounds = value => ratio ? multiply(value, ratio) : value;
        const near = (a, b) => Math.abs(a[0] / a[1] - b[0] / b[1]) <= Math.max(1 / 512, 1.01 / (4 * divisions));
        const plain = ratio && ratio[0] !== ratio[1] ? ratio : null;
        if (written && notated(written) && (near(sounds(written), lasts) || !lasts[0])) event.dur = written;
        else {
          const value = plain ? multiply(lasts, [ratio[1], ratio[0]]) : lasts;
          event.dur = notated(value) ? value : written && notated(written) ? written : null;
          if (!event.dur) { event.parts = noteDurations(value); if (!event.parts) { missing.add("notes of irregular length"); return; } }
        }
        if (plain && event.dur) { event.ratio = plain; event.count = modification.number("actual-notes"); }
        // Rounded divisions must not open gaps between notes.
        if (last && near(last.end, start)) event.onset = last.end;
        else if (last && compare(start, last.end) < 0) { missing.add("notes that overlap in one voice"); return; }
        event.end = add(event.onset, event.dur ? plain ? multiply(event.dur, plain) : event.dur : lasts);
        if (pitch) event.notes = [];
        else if (!item.has("rest")) return;
        else if (item.attributes["print-object"] === "no") event.hidden = true;
        placeGraces(key, last, event);
        items.push(event);
        everyEvent.push(event);
        previous = event;
        const voiceName = `${staff} ${name}`;
        readNotations(item, event, plain, voiceName);
        if (pitch) addNote(event, pitch, item);
        const trilled = openTrills.get(voiceName);
        if (trilled && trilled !== event && String(diatonicOf(trilled)) !== String(diatonicOf(event))) {
          openTrills.delete(voiceName);
          delete event.trillLine;
        }
        const lyrics = new Map();
        for (const lyric of pitch ? item.all("lyric") : []) {
          const text = lyric.all("text").map(part => part.text).join(" ").trim();
          const verse = Number((lyric.attributes.number ?? "1").match(/\d+$/)?.[0] ?? 1);
          if (!text || verse < 1 || verse > 20 || lyrics.has(verse)) continue;
          const goesOn = ["begin", "middle"].includes(lyric.value("syllabic"));
          lyrics.set(verse, {verse, text: text.slice(0, 100), ...(goesOn ? {hyphen: true} : lyric.has("extend") && {extend: true})});
        }
        if (lyrics.size) event.lyrics = [...lyrics.values()].sort((a, b) => a.verse - b.verse);
      }

      // Grace notes wait for the note that follows them in their voice.
      function readGrace(item) {
        const pitch = readPitch(item), key = `${index} ${staffOf(item)} ${item.value("voice") ?? "1"}`;
        if (!pitch) return;
        if (item.has("chord") && lastGrace) { addNote(lastGrace, pitch, item); return; }
        const type = VALUES[item.value("type")] ?? [1, 8], dur = dotsOf(type, Math.min(3, item.all("dot").length));
        lastGrace = {id: id("e"), dur: notated(dur) ? dur : type, notes: [], voice: item.value("voice") ?? "1", staff: staffOf(item), measure: index, onset: cursor,
          ...(item.find("grace").attributes.slash === "yes" && {slash: true})};
        addNote(lastGrace, pitch, item);
        const before = tracks.get(key)?.items.at(-1);
        if (item.find("grace").attributes["steal-time-previous"] && before?.notes) attach("after", before, [lastGrace]);
        else graces.set(key, [...graces.get(key) ?? [], lastGrace]);
      }
      function attach(list, event, small) {
        for (const item of small) { item.host = event; item.onset = event.onset; }
        event[list] = [...event[list] ?? [], ...small];
      }
      function placeGraces(key, last, next = null) {
        const waiting = graces.get(key);
        if (!waiting) return;
        graces.delete(key);
        if (next?.notes) attach("grace", next, waiting);
        else if (last?.notes) attach("after", last, waiting);
        else missing.add("grace notes before a rest");
      }

      function readPitch(item) {
        const pitch = item.find("pitch"), display = item.find("unpitched");
        if (pitch) {
          const alter = pitch.number("alter") ?? 0;
          if (!Number.isInteger(alter)) missing.add("quarter tones");
          return {step: pitch.value("step"), alter: Math.max(-2, Math.min(2, Math.round(alter))), octave: pitch.number("octave")};
        }
        if (display) return {step: display.value("display-step") ?? "B", alter: 0, octave: display.number("display-octave") ?? 4};
        return null;
      }

      function addNote(event, pitch, item) {
        if (!event.notes || !/^[A-G]$/.test(pitch.step ?? "") || !Number.isInteger(pitch.octave) || pitch.octave < 0 || pitch.octave > 9) return;
        if (event.notes.some(note => note.step === pitch.step && note.octave === pitch.octave)) { missing.add("two notes of a chord on one line"); return; }
        const fingering = item.all("notations").flatMap(list => list.all("technical")).flatMap(list => list.all("fingering")).map(finger => finger.text.trim()).join("").slice(0, 5);
        const note = {id: id("n"), ...pitch, ...(fingering && {fingering})};
        event.notes.push(note);
        const key = `${pitch.step}${pitch.alter} ${pitch.octave}`;
        const types = new Set([...item.all("tie"), ...item.all("notations").flatMap(list => list.all("tied"))].map(tie => tie.attributes.type));
        const open = openTies.get(key) ?? [], begins = {event, note};
        if (types.has("stop")) {
          // Two voices may hold the same pitch: the one in this voice goes on.
          const found = open.findLastIndex(other => other.event.voice === event.voice);
          const from = open.splice(found >= 0 ? found : open.length - 1, 1)[0];
          if (from) ties.push({from, to: {event, note}});
        }
        if (types.has("start")) open.push(begins);
        openTies.set(key, open);
        // Slurs may be written on any note of a chord.
        for (const slur of item.all("notations").flatMap(list => list.all("slur"))) readSlur(slur, event);
      }

      function readSlur(slur, event) {
        const number = slur.attributes.number ?? "1";
        if (slur.attributes.type === "stop") {
          const from = openSlurs.get(number);
          openSlurs.delete(number);
          if (from) slurs.push({ from: from.event, to: event, ...(from.side && {side: from.side})});
        } else if (slur.attributes.type === "start")
          openSlurs.set(number, {event, side: {above: "up", below: "down"}[slur.attributes.placement] ?? {over: "up", under: "down"}[slur.attributes.orientation]});
      }

      function readNotations(item, event, plain, voice) {
        const lists = item.all("notations");
        for (const tuplet of lists.flatMap(list => list.all("tuplet"))) {
          if (tuplet.attributes.type === "start" && plain) openTuplets.set(voice, id("u"));
          else if (tuplet.attributes.type === "stop") event.lastOfTuplet = true;
        }
        if (plain) {
          event.group = openTuplets.get(voice) ?? null;
          if (event.lastOfTuplet) openTuplets.delete(voice);
        }
        const signs = [];
        for (const list of lists.flatMap(item => item.all("articulations"))) for (const {name} of list.children)
          if (SIGNS[name]) signs.push(SIGNS[name]); else missing.add("some articulations");
        for (const sign of lists.flatMap(list => list.all("ornaments")).flatMap(list => list.children)) {
          if (ORNAMENTS[sign.name]) signs.push(ORNAMENTS[sign.name]);
          else if (sign.name === "wavy-line") readWavyLine(sign.attributes.type, event, voice);
          else if (sign.name === "tremolo" && !["start", "stop", "unmeasured"].includes(sign.attributes.type)) event.tremolo = Math.min(4, Math.max(1, Number(sign.text) || 1));
          else missing.add(sign.name === "tremolo" ? "tremolos between two notes" : "some ornaments");
        }
        if (openTrills.has(voice)) event.trillLine = true;
        if (lists.some(list => list.has("fermata"))) signs.push("fermata");
        if (signs.length) event.articulations = ARTICULATIONS.filter(name => signs.includes(name));
        for (const child of lists.flatMap(list => list.children)) if (!KNOWN.has(child.name)) missing.add("arpeggios, glissandos and other signs");
      }

      // The line of a trill goes on over notes that repeat its pitch.
      function readWavyLine(type, event, voice) {
        if (type === "start") { openTrills.set(voice, event); event.trillLine = true; }
        else if (type === "stop") openTrills.delete(voice);
      }

      function addTempo(onset, {text = null, beat = null, bpm = null}) {
        const old = marks.find(mark => mark.type === "tempo" && mark.measure === index && compare(mark.onset, onset) === 0);
        const mark = old ?? {type: "tempo", measure: index, staff: staffIds[0][0], onset};
        if (text && !mark.text) mark.text = text;
        if (beat && bpm && !mark.beat) Object.assign(mark, {beat, bpm});
        if (!old && (mark.text || mark.beat)) marks.push(mark);
      }

      function readDirection(item) {
        // Many programs use an offset only to move the sign on the page.
        const onset = at(item), staff = staffOf(item), moved = !ours && Boolean(item.number("offset"));
        const types = item.all("direction-type").flatMap(type => type.children);
        if (item.attributes["print-object"] === "no") return;
        const words = types.filter(type => ["words", "rehearsal"].includes(type.name)).map(type => type.text.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 200).trim();
        const metronome = types.find(type => type.name === "metronome");
        let beat = null, bpm = null;
        if (metronome) {
          const units = metronome.all("beat-unit"), value = VALUES[units[0]?.text.trim()];
          bpm = Number((metronome.value("per-minute") ?? "").match(/\d+(\.\d+)?/)?.[0]);
          if (units.length === 1 && value && bpm > 0 && bpm <= 1000) beat = dotsOf(value, Math.min(3, metronome.all("beat-unit-dot").length));
          else missing.add("tempo changes between note values");
        }
        const isTempo = beat || (words && (item.attributes.directive === "yes" || item.find("sound")?.attributes.tempo));
        if (isTempo) addTempo(onset, {text: words, beat, bpm});
        else if (words) marks.push({type: "direction", measure: index, staff, onset, moved, text: words});
        for (const type of types) {
          if (type.name === "dynamics") for (const child of type.children) {
            const text = child.name === "other-dynamics" ? child.text.trim() : child.name;
            if (/^[pmfsrz]{1,6}$/.test(text)) marks.push({type: "dynamic", measure: index, staff, onset, moved, text});
            else if (text) marks.push({type: "direction", measure: index, staff, onset, moved, text});
          } else if (type.name === "segno" || type.name === "coda") marks.push({type: "direction", measure: index, staff, onset, text: type.name === "segno" ? "Segno" : "Coda"});
          else if (type.name === "wedge") {
            const number = type.attributes.number ?? "1", kind = type.attributes.type;
            if (kind === "stop") {
              const from = openWedges.get(number);
              openWedges.delete(number);
              if (from) hairpins.push({...from, until: {measure: index, onset, moved}});
            } else if (kind === "crescendo" || kind === "diminuendo") openWedges.set(number, {type: kind, staff, measure: index, onset, moved});
          } else if (type.name === "octave-shift") missing.add("octave lines (the notes are written where they sound)");
          else if (type.name === "pedal") missing.add("pedal signs");
          else if (!["words", "rehearsal", "metronome"].includes(type.name)) missing.add("some lines and signs over the staff");
        }
      }

      function readHarmony(item) {
        const kind = item.find("kind"), root = item.value("root/root-step");
        if (item.attributes["print-object"] === "no" || !kind) return;
        if (!root && !kind.attributes.text) { missing.add("chord symbols without a root"); return; }
        const text = kind.text.trim() === "none" ? kind.attributes.text || "N.C." : writeChord({root: root ?? "", alter: item.number("root/root-alter") ?? 0, kind: kind.text.trim(),
          text: kind.attributes.text ?? null, bass: item.value("bass/bass-step"), bassAlter: item.number("bass/bass-alter") ?? 0,
          degrees: item.all("degree").map(degree => ({value: degree.number("degree-value"), alter: degree.number("degree-alter") ?? 0, type: degree.value("degree-type")}))});
        if (text) marks.push({type: "chord", measure: index, staff: staffOf(item), onset: at(item), text: text.slice(0, 200)});
      }

      function readBarline(item) {
        const left = item.attributes.location === "left";
        const style = BARLINES[item.value("bar-style")], repeat = item.find("repeat")?.attributes;
        if (repeat?.direction === "forward") measure.repeatStart = true;
        else if (repeat?.direction === "backward") measure.repeatEnd = Math.min(99, Math.max(2, Number(repeat.times) || 2));
        else if (style && left && index) measures[index - 1].barline ??= style;
        else if (style && !left) measure.barline ??= style;
        const ending = item.find("ending");
        if (!ending) return;
        const numbers = [...new Set((ending.attributes.number ?? "").match(/\d+/g)?.map(Number) ?? [])].filter(n => n > 0 && n < 100).sort((a, b) => a - b);
        if (ending.attributes.type === "start") { if (numbers.length) openEnding = {numbers, last: false}; }
        else if (openEnding) openEnding.last = true;
      }
    });
    finishVoices(voices);
  });

  // Voices of a staff take the numbers 1 to 4, the lowest name first. MuseScore
  // and Mezzoforte give 1 to 4 to the first staff, 5 to 8 to the second.
  function finishVoices(voices) {
    for (const [staff, names] of voices) {
      const order = names.toSorted((a, b) => Number(a) - Number(b) || (a < b ? -1 : 1));
      if (order.length > 4) missing.add("more than four voices on a staff");
      const fixed = order.map(name => (Number(name) - 1) % 4 + 1);
      const numbers = /Mezzoforte|MuseScore/.test(software) && new Set(fixed).size === order.length && fixed.every(Number.isInteger) ? fixed : order.map((_, i) => i + 1);
      for (const track of tracks.values()) if (track.staff === staff) track.voice = numbers[order.indexOf(track.name)];
    }
  }

  if (!times.has(0)) times.set(0, [4, 4]);
  let time = null, before = 0;
  measures.forEach((measure, index) => {
    if (times.has(index) && String(times.get(index)) !== String(time)) { time = times.get(index); measure.time = time; }
    const key = keys.get(index) ?? before;
    if (index === 0 || key !== before) measure.key = key;
    before = key;
    const full = timeLength(time), content = contents[index];
    // A pickup, or any measure that is shorter or longer than its time.
    const short = compare(content, full) < 0;
    if (content[0] > 0 && compare(content, full) !== 0 && (!short || implicit.has(index) || index === 0 || index === count - 1 ||
      partElements.every(part => part.all("measure").length > index)) && Math.abs(content[0] / content[1] - full[0] / full[1]) > 1 / 256) measure.length = content;
    if (measure.barline && (measure.repeatEnd || (index === count - 1 && measure.barline === "final"))) delete measure.barline;
  });
  document.measures = measures;
  const lengthOf = index => measures[index].length ?? timeLength(measures.slice(0, index + 1).findLast(measure => measure.time).time);

  // Events, with rests where a voice pauses.
  const kept = new Set();
  for (const {index, staff, voice, items} of [...tracks.values()].sort((a, b) => a.index - b.index)) {
    if (voice > 4 || !items.some(item => item.notes || item.articulations)) continue;
    groupTuplets(items, id);
    const events = [], total = lengthOf(index), beats = measures.slice(0, index + 1).findLast(measure => measure.time).time;
    let at = ZERO;
    const pause = until => {
      if (compare(until, at) <= 0) return;
      const values = restDurations(at, until, beats) ?? noteDurations(subtract(until, at)) ?? [];
      // Where another voice sounds, silence that nobody wrote stays unseen.
      events.push(...values.map(dur => ({id: id("e"), dur, rest: true, ...(voice > 1 && {hidden: true})})));
    };
    for (const item of items) {
      if (item.notes && !item.notes.length) continue;
      pause(item.onset);
      at = item.end;
      const {dur, ratio, tuplet, count: number, notes, hidden, articulations, lyrics, tremolo, trillLine} = item;
      for (const list of [notes, ...GRACES.flatMap(name => (item[name] ?? []).map(small => small.notes))])
        list?.sort((a, b) => a.octave - b.octave || "CDEFGAB".indexOf(a.step) - "CDEFGAB".indexOf(b.step));
      const [grace, after] = GRACES.map(name => item[name]?.filter(small => small.notes.length).map(small => {
        kept.add(small);
        const {id, dur, notes, slash} = small;
        return {id, dur, ...(slash && {slash}), notes};
      }));
      const around = notes ? {...(grace?.length && {grace}), ...(after?.length && {after}), ...(tremolo && {tremolo}), ...(trillLine && {trillLine})} : {};
      const sound = notes ? {notes} : {rest: true, ...(hidden && {hidden})};
      if (dur) events.push({id: item.id, dur, ...(ratio && {ratio, tuplet, ...(number >= 2 && number <= 99 && {count: number})}), ...sound,
        ...(articulations && {articulations}), ...(lyrics && {lyrics}), ...around});
      else splitEvent(item, sound, events, around);
      kept.add(item);
    }
    pause(total);
    if (events.length) document.voices.push({id: id("v"), measure: measures[index].id, staff, voice, events});
  }

  // A length that one note cannot write becomes several, tied.
  function splitEvent(item, sound, events, {grace, after, ...every}) {
    let last = null;
    item.parts.forEach((dur, i) => {
      const event = {id: i ? id("e") : item.id, dur, ...(sound.rest ? {rest: true} : {notes: i ? item.notes.map(note => ({id: id("n"), step: note.step, alter: note.alter, octave: note.octave})) : item.notes})};
      if (!i) Object.assign(event, item.articulations && {articulations: item.articulations}, item.lyrics && {lyrics: item.lyrics}, grace && {grace});
      Object.assign(event, every, after && i === item.parts.length - 1 && {after});
      if (last?.notes) last.notes.forEach((note, k) => document.spans.push({id: id("x"), type: "tie", from: note.id, to: event.notes[k].id}));
      events.push(event);
      last = event;
    });
    if (last.notes) item.tails = new Map(item.notes.map((note, k) => [note.id, last.notes[k].id]));
  }

  for (const {from, to} of ties) if (kept.has(from.event) && kept.has(to.event))
    document.spans.push({id: id("x"), type: "tie", from: from.event.tails?.get(from.note.id) ?? from.note.id, to: to.note.id});
  const order = (a, b) => a.measure - b.measure || compare(a.onset, b.onset);
  for (const {from, to, side} of slurs) {
    if (from === to || !kept.has(from) || !kept.has(to) || order(from, to) > 0) continue;
    if (from.staff !== to.staff) { missing.add("slurs between two staves"); continue; }
    document.spans.push({id: id("x"), type: "slur", from: from.id, to: to.id, ...(side && ours && {side})});
  }

  // Signs that were moved on the page go back to the note they belong to.
  const starts = new Map();
  for (const event of kept) {
    const key = `${event.measure} ${event.staff}`;
    if (!starts.has(key)) starts.set(key, []);
    starts.get(key).push(event.onset);
  }
  const settle = ({measure, onset, moved}, staff, most = Infinity) => {
    const value = ([n, d]) => n / d, distance = other => Math.abs(value(other) - value(onset));
    const near = moved && (starts.get(`${measure} ${staff}`) ?? [ZERO]).toSorted((a, b) => distance(a) - distance(b))[0];
    return near && distance(near) <= most ? near : onset;
  };
  for (const mark of marks) mark.onset = settle(mark, mark.staff);
  for (const {type, staff, measure, onset, moved, until} of hairpins) {
    let start = {measure, onset: settle({measure, onset, moved}, staff, 1 / 8)};
    let end = {measure: until.measure, onset: settle(until, staff, 1 / 8)};
    if (compare(start.onset, lengthOf(start.measure)) >= 0) start = {measure: start.measure + 1, onset: ZERO};
    if (compare(end.onset, lengthOf(end.measure)) > 0) end.onset = lengthOf(end.measure);
    if (end.onset[0] === 0 && end.measure) end = {measure: end.measure - 1, onset: lengthOf(end.measure - 1)};
    if (start.measure < count && order(start, end) < 0)
      marks.push({type, staff, ...start, until: {measure: measures[end.measure].id, onset: end.onset}});
  }

  const seen = new Set();
  const list = marks.filter(mark => {
    const key = `${mark.type} ${mark.measure} ${mark.staff} ${mark.onset} ${mark.text ?? ""} ${JSON.stringify(mark.until ?? "")}`;
    return !seen.has(key) && seen.add(key);
  }).map(({type, measure, staff, onset, moved: _, ...rest}) => ({id: id("k"), type, measure: measures[measure].id, staff, onset, ...rest}));
  if (list.length) document.marks = list;
  placeClefs(document, clefs, measures, lengthOf, id);

  if ([...tracks.values()].some(track => track.voice > 2)) missing.add("voices after the second, which stay in the file but are not drawn");
  const errors = validateDocument(document);
  if (errors.length) throw new Error(`cannot be read (${errors[0].path}: ${errors[0].message})`);
  return {document, missing: [...missing]};
}

// Tuplets need names. Where the file does not say where one ends, it is full
// as soon as its notes fill a value that can be written.
function groupTuplets(items, id) {
  let name = null, group = null, sum = ZERO, last = null;
  for (const item of items) {
    if (!item.ratio) { name = null; continue; }
    const follows = last && compare(last.end, item.onset) === 0 && String(last.ratio) === String(item.ratio);
    if (!name || !follows || item.group !== group) { name = id("u"); sum = ZERO; }
    group = item.group;
    item.tuplet = name;
    sum = add(sum, multiply(item.dur, item.ratio));
    last = item;
    const smallest = Math.max(...items.filter(other => other.tuplet === name).map(other => other.dur[1]));
    if (item.lastOfTuplet || (!group && (sum[1] & (sum[1] - 1)) === 0 && sum[1] <= smallest && notated(sum))) name = null;
  }
}

function readPage(root, document) {
  const millimetres = root.number("defaults/scaling/millimeters"), tenths = root.number("defaults/scaling/tenths");
  if (!millimetres || !tenths) return;
  const size = value => Math.round(value * millimetres / tenths * 100) / 100;
  const staff = size(40), layout = root.find("defaults/page-layout");
  if (staff >= 2 && staff <= 40) document.style.staffHeight = staff;
  const width = size(layout?.number("page-width") ?? 0), height = size(layout?.number("page-height") ?? 0);
  if (!(width >= 50 && width <= 2000 && height >= 50 && height <= 2000)) return;
  Object.assign(document.page, {width, height});
  const margins = Object.fromEntries(["top", "right", "bottom", "left"].map(side => [side, size(layout.number(`page-margins/${side}-margin`) ?? 85)]));
  if (Object.values(margins).every(value => value >= 0) && width - margins.left - margins.right >= 50 && height - margins.top - margins.bottom >= 50) document.page.margins = margins;
}

function readParts(root, document, elements, id) {
  const names = new Map((root.find("part-list")?.all("score-part") ?? []).map(part => [part.attributes.id, part]));
  const text = value => (value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  document.parts = elements.map(element => {
    const about = names.get(element.attributes.id);
    const count = Math.min(8, Math.max(1, ...element.all("measure").flatMap(measure => measure.all("attributes")).map(item => item.number("staves") ?? 1)));
    const shortName = text(about?.value("part-abbreviation"));
    return {id: id("p"), name: text(about?.value("part-name")), ...(shortName && {shortName}), staves: Array.from({length: count}, () => ({id: id("s"), clef: "G2"}))};
  });
  // Brackets around neighbouring parts.
  const open = new Map(), groups = [];
  let at = -1;
  const present = new Map(elements.map((element, i) => [element.attributes.id, i]));
  for (const item of root.find("part-list")?.children ?? []) {
    if (item.name === "score-part") at = present.get(item.attributes.id) ?? at;
    else if (item.name === "part-group") {
      const number = item.attributes.number ?? "1";
      if (item.attributes.type === "start") open.set(number, {from: at + 1, item});
      else if (open.has(number)) {
        const {from, item: start} = open.get(number);
        open.delete(number);
        if (["bracket", "square", "brace"].includes(start.value("group-symbol")) && at > from)
          groups.push({id: id("g"), from: document.parts[from].id, to: document.parts[at].id, barlines: start.value("group-barline") === "yes"});
      }
    }
  }
  if (groups.length) document.groups = groups;
  if (document.parts.length > 1 && document.parts.some(part => part.name)) document.style.partNames = "first";

  const credits = role => root.all("credit").find(credit => credit.value("credit-type") === role)?.all("credit-words").map(words => words.text).join("").trim() || null;
  const creator = type => root.find("identification")?.all("creator").find(item => (item.attributes.type ?? "composer") === type)?.text.trim() || null;
  const guessed = guessCredits(root);
  const texts = {title: credits("title") ?? root.value("work/work-title") ?? root.value("movement-title") ?? guessed.title,
    subtitle: credits("subtitle") ?? root.value("work/work-number") ?? (root.value("work/work-title") ? root.value("movement-title") : null) ?? guessed.subtitle,
    composer: creator("composer") ?? credits("composer") ?? guessed.composer, lyricist: creator("lyricist") ?? creator("poet") ?? credits("lyricist") ?? guessed.lyricist,
    copyright: root.value("identification/rights") ?? credits("rights") ?? guessed.copyright};
  for (const [role, content] of Object.entries(texts))
    if (content && !(role === "subtitle" && content === texts.title)) document.freeItems.push({...newText(document, role), text: content});
}

// Texts of the first page that do not say what they are: their place tells.
function guessCredits(root) {
  const width = root.number("defaults/page-layout/page-width") ?? 1200, height = root.number("defaults/page-layout/page-height") ?? 1700;
  const texts = root.all("credit").filter(credit => (credit.attributes.page ?? "1") === "1" && !credit.has("credit-type")).flatMap(credit => {
    const words = credit.all("credit-words"), [first] = words;
    if (!first) return [];
    const number = name => Number(first.attributes[name] ?? NaN);
    const x = number("default-x") / width, y = number("default-y") / height, side = first.attributes.justify ?? first.attributes.halign;
    return [{content: words.map(item => item.text).join("").trim(), size: number("font-size") || 0,
      place: side === "center" || (!side && x > 0.35 && x < 0.65) ? "center" : side === "right" || x > 0.65 ? "right" : "left", top: !(y < 0.6), bottom: y < 0.25}];
  }).filter(({content}) => content);
  const top = place => texts.filter(item => item.top && item.place === place);
  const [title, subtitle] = top("center").sort((a, b) => b.size - a.size);
  return {title: title?.content ?? null, subtitle: subtitle?.content ?? null, composer: top("right")[0]?.content ?? null,
    lyricist: top("left")[0]?.content ?? null, copyright: texts.find(item => item.bottom)?.content ?? null};
}

function placeClefs(document, clefs, measures, lengthOf, id) {
  const staves = new Map(document.parts.flatMap(part => part.staves.map(staff => [staff.id, staff])));
  const changes = new Map();
  for (const {staff, clef, ...place} of clefs) {
    let {measure, onset} = place;
    // Some programs write a new clef at the end of the measure before.
    if (measure + 1 < measures.length && compare(onset, lengthOf(measure)) >= 0) { measure++; onset = ZERO; }
    if (measure === 0 && onset[0] === 0) staves.get(staff).clef = clef;
    else changes.set(`${measure} ${staff} ${onset}`, {measure, staff, onset, clef});
  }
  const current = new Map([...staves].map(([staff, {clef}]) => [staff, clef]));
  const list = [];
  for (const change of [...changes.values()].sort((a, b) => a.measure - b.measure || compare(a.onset, b.onset))) {
    if (current.get(change.staff) === change.clef) continue;
    current.set(change.staff, change.clef);
    list.push({id: id("c"), ...change, measure: measures[change.measure].id});
  }
  if (list.length) document.clefs = list;
}
