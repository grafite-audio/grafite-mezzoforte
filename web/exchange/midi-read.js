// Turns a MIDI file into a score. This is not quantisation: each time goes to
// the nearest point of a grid, and the caller learns how many notes were far
// from it. Music played freely needs to be put in time first.
//
// Times here are whole numbers: a whole note is 192, so that 64ths (3) and
// triplets of 16ths (8) are both exact.
import {createDocument} from "../model/document.js";
import {fraction} from "../model/fraction.js";
import {restDurations, spellChord} from "../model/music.js";
import {readMidiFile} from "./midi-file.js";

const WHOLE = 192, QUARTER = 48, EIGHTH = 24;
const TRIPLET = 16, SMALL_TRIPLET = 8;
const FAR = 3.5;           // from a point of the grid
const MIDDLE = 60;
export const GRIDS = {24: "Eighth", 12: "16th", 6: "32nd"};

const PROGRAMS = ("Piano|Piano|Piano|Piano|Electric piano|Electric piano|Harpsichord|Clavinet|Celesta|Glockenspiel|Music box|Vibraphone|Marimba|Xylophone|Tubular bells|Dulcimer|" +
  "Organ|Organ|Organ|Organ|Reed organ|Accordion|Harmonica|Bandoneon|Guitar|Guitar|Electric guitar|Electric guitar|Electric guitar|Electric guitar|Electric guitar|Guitar harmonics|" +
  "Bass|Bass|Bass|Bass|Bass|Bass|Synth bass|Synth bass|Violin|Viola|Cello|Double bass|Strings|Strings|Harp|Timpani|Strings|Strings|Strings|Strings|Choir|Voice|Voice|Orchestra hit|" +
  "Trumpet|Trombone|Tuba|Trumpet|Horn|Brass|Brass|Brass|Soprano sax|Alto sax|Tenor sax|Baritone sax|Oboe|English horn|Bassoon|Clarinet|" +
  "Piccolo|Flute|Recorder|Pan flute|Bottle|Shakuhachi|Whistle|Ocarina").split("|");
const isKeyboard = ({program, drums}) => !drums && (program === null || program < 8 || (program >= 16 && program < 21));

// Where the drums of General MIDI stand on a staff.
const DRUM_PLACES = {35: "F4", 36: "F4", 37: "C5", 38: "C5", 39: "C5", 40: "C5", 41: "G4", 42: "G5", 43: "A4", 44: "D4", 45: "A4", 46: "G5", 47: "B4", 48: "D5", 49: "A5",
  50: "E5", 51: "F5", 52: "A5", 53: "F5", 55: "A5", 57: "A5", 59: "F5"};

const average = list => list.reduce((total, value) => total + value, 0) / list.length;

// What a file holds, with a proposal for each choice of the user: {title, key,
// grid, tracks: [{name, notes, drums, staves}]}. `staves` is "one", "two" or
// "lower", the left hand of the track before.
export function openMidi(bytes) {
  const file = readMidiFile(bytes), used = new Map();
  const tracks = file.tracks.map((track, i) => {
    const pitches = track.notes.map(note => note.pitch), before = file.tracks[i - 1];
    const known = track.name || (track.drums ? "Drums" : track.program === null ? "" : PROGRAMS[track.program] ?? (track.program < 104 ? "Synth" : "Instrument"));
    const number = (used.get(known) ?? 0) + 1;
    used.set(known, number);
    const isLower = before && isKeyboard(track) && isKeyboard(before) && file.tracks.length === 2 && average(before.notes.map(note => note.pitch)) > average(pitches);
    const isWide = isKeyboard(track) && Math.min(...pitches) < MIDDLE - 5 && Math.max(...pitches) > MIDDLE + 7;
    return {name: known && number > 1 ? `${known} ${number}` : known || (file.tracks.length > 2 ? `Track ${i + 1}` : "Piano"), notes: pitches.length, drums: track.drums,
      staves: isLower ? "lower" : isWide && file.tracks.length !== 2 ? "two" : "one"};
  });
  const melodic = file.tracks.filter(track => !track.drums).flatMap(track => track.notes);
  return {file, title: file.title, key: file.keys[0] ?? guessKey(melodic), hasKey: file.keys.length > 0, grid: guessGrid(file), tracks};
}

// How well the major and minor scales suit the notes, after Krumhansl.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function guessKey(notes) {
  const weights = Array(12).fill(0);
  for (const {pitch, start, end} of notes) weights[pitch % 12] += Math.min(end - start, 4000) + 1;
  const mean = average(weights);
  let best = {score: -Infinity, key: 0, minor: false};
  for (const [profile, minor] of [[MAJOR, false], [MINOR, true]]) {
    const middle = average(profile), size = Math.hypot(...profile.map(value => value - middle));
    for (let tonic = 0; tonic < 12; tonic++) {
      const score = profile.reduce((total, value, i) => total + (value - middle) * (weights[(tonic + i) % 12] - mean), 0) / size;
      const fifths = ((((tonic + (minor ? 3 : 0)) * 7) % 12) + 12) % 12;
      if (score > best.score) best = {score, key: fifths > 6 ? fifths - 12 : fifths, minor};
    }
  }
  return {time: 0, key: best.key, minor: best.minor};
}

const scaleOf = file => WHOLE / (file.division * 4);
const distance = (value, step) => Math.abs(value - Math.round(value / step) * step);

function guessGrid(file) {
  const starts = file.tracks.flatMap(track => track.notes.map(note => note.start * scaleOf(file)));
  const errors = step => starts.map(start => Math.min(distance(start, step), distance(start, TRIPLET))), error = step => average(errors(step));
  // A few 16ths among many eighths still need their grid.
  if (errors(24).every(value => value < 2)) return 24;
  return error(12) > 1.2 && error(6) < error(12) / 2 ? 6 : 12;
}

// ---- Measures ----

// [{start, end, time, key, minor, showTime, showKey, irregular}]
function planMeasures(file, scale, until, key) {
  const at = list => list.map(item => ({...item, at: Math.round(item.time * scale)}));
  const times = at(file.times), keys = key ? [{at: 0, ...key}] : at(file.keys), measures = [];
  let start = 0, beats = [4, 4], now = {key: 0, minor: false};
  while (start < until || !measures.length) {
    const change = times.findLast(item => item.at <= start + 1), next = keys.findLast(item => item.at <= start + QUARTER);
    beats = change?.beats ?? beats;
    now = next ?? now;
    const last = measures.at(-1);
    let end = start + beats[0] * WHOLE / beats[1];
    // A signature that comes early cuts the measure.
    const cut = times.find(item => item.at > start + 1 && item.at < end - 1);
    const irregular = Boolean(cut) && cut.at % 3 === 0;
    if (irregular) end = cut.at;
    measures.push({start, end, time: beats, key: now.key, minor: now.minor, irregular,
      showTime: !last || String(last.time) !== String(beats), showKey: !last || last.key !== now.key});
    start = end;
  }
  return measures;
}

const isCompound = ([beats, unit]) => unit >= 8 && beats % 3 === 0;
const beatOf = ([beats, unit]) => isCompound([beats, unit]) ? WHOLE * 3 / unit : unit === 8 || unit === 16 ? EIGHTH : QUARTER;

// ---- The grid ----

// Moves the notes of a track to the grid. Each quarter counts in two or in
// three, whichever is closer. Returns the notes and how many were far.
function toGrid(notes, scale, measures, {grid, triplets}) {
  const cells = new Map();
  const cellOf = time => {
    const measure = measures.findLast(item => item.start <= time + 4) ?? measures[0];
    const mayBend = triplets && !isCompound(measure.time) && beatOf(measure.time) === QUARTER;
    const start = measure.start + Math.floor((time + 4 - measure.start) / QUARTER) * QUARTER;
    if (!cells.has(start)) cells.set(start, {start, limit: measure.end, mayBend: mayBend && start + QUARTER <= measure.end, inside: [], step: grid});
    return cells.get(start);
  };
  const raw = notes.map(note => ({...note, at: note.start * scale, length: Math.max(1, (note.end - note.start) * scale)}));
  for (const note of raw) cellOf(note.at).inside.push(note.at);
  for (const cell of cells.values()) {
    if (!cell.mayBend) continue;
    const cost = (step, toll) => cell.inside.reduce((total, time) => total + distance(time - cell.start, step) + toll, 0);
    // Triplets have to earn their place.
    const choices = [[grid, cost(grid, 0)], [TRIPLET, cost(TRIPLET, 1)], ...(grid < EIGHTH && cell.inside.length > 3 ? [[SMALL_TRIPLET, cost(SMALL_TRIPLET, 2)]] : [])];
    cell.step = choices.reduce((best, choice) => choice[1] < best[1] ? choice : best)[0];
  }
  const snap = time => { const {start, step, limit} = cellOf(time); return Math.min(limit, start + Math.max(0, Math.round((time - start) / step)) * step); };
  let far = 0;
  const seen = new Map();
  for (const note of raw) {
    const start = snap(note.at), {step, limit} = cellOf(start), end = snap(start + note.length);
    if (Math.abs(start - note.at) > FAR) far++;
    // The same key twice at once is one note.
    const name = `${start} ${note.pitch}`, twin = seen.get(name);
    if (twin) twin.end = Math.max(twin.end, end);
    else seen.set(name, {start, end: end > start ? end : Math.min(limit, start + step), pitch: note.pitch});
  }
  return {far, notes: [...seen.values()].sort((a, b) => a.start - b.start || b.pitch - a.pitch)};
}

// ---- Hands and voices ----

// Both are the same question: at each moment, how many of the notes, from the
// top, go to the first of two groups? The best answers so far are carried on.
const WIDTH = 32;
function divide(notes, begin, step) {
  const moments = [...Map.groupBy(notes, note => note.start).values()];
  let paths = [{state: begin, cost: 0, cut: 0, before: null}];
  for (const chord of moments) {
    const next = [];
    for (const path of paths) for (let cut = 0; cut <= chord.length; cut++) {
      const {state, cost} = step(path.state, chord.slice(0, cut), chord.slice(cut));
      next.push({state, cost: path.cost + cost, cut, before: path});
    }
    paths = next.sort((a, b) => a.cost - b.cost).slice(0, WIDTH);
  }
  const first = [], second = [];
  let [path] = paths;
  for (const chord of moments.toReversed()) {
    first.push(...chord.slice(0, path.cut));
    second.push(...chord.slice(path.cut));
    path = path.before;
  }
  return [first, second].map(list => list.sort((a, b) => a.start - b.start || b.pitch - a.pitch));
}

const REACH = 12;          // semitones that a hand covers with ease
function divideHands(notes) {
  return divide(notes, {right: MIDDLE + 9, left: MIDDLE - 14}, (state, right, left) => {
    const next = {...state};
    let cost = 0;
    for (const [hand, own, side] of [["right", right, 1], ["left", left, -1]]) {
      if (!own.length) continue;
      const centre = (own[0].pitch + own.at(-1).pitch) / 2;
      cost += Math.max(0, own[0].pitch - own.at(-1).pitch - REACH) + Math.abs(centre - state[hand]) * 0.08;
      for (const {pitch} of own) cost += Math.max(0, (MIDDLE - pitch) * side) * 0.25;
      next[hand] = centre;
    }
    return {state: next, cost};
  });
}

const lengthOf = chord => chord.map(note => note.end).sort((a, b) => a - b)[chord.length >> 1];
function divideVoices(notes, startOf) {
  const silent = {end: -1, high: null, low: null, count: 0};
  const voices = divide(notes, [silent, silent], (state, upper, lower) => {
    let cost = 0;
    const next = [upper, lower].map((own, i) => {
      const before = state[i], [{start}] = own.length ? own : [upper[0] ?? lower[0]];
      if (!own.length) return before;
      const end = lengthOf(own);
      // Notes cut short, and notes of a chord with a length that is not theirs.
      cost += Math.max(0, before.end - start - 6) / 12 * before.count + own.reduce((total, note) => total + Math.abs(note.end - end), 0) / 24;
      if (before.high !== null) cost += Math.abs(own[0].pitch - before.high) * 0.02;
      if (i) cost += 0.7 + (before.end < start ? 0.8 : 0);
      return {end, high: own[0].pitch, low: own.at(-1).pitch, count: own.length};
    });
    const [{start}] = [...upper, ...lower];
    if (!upper.length && state[0].end <= start) cost += 3;
    // The first voice stays above the second.
    if (next[0].end > start && next[1].end > start && next[0].low !== null && next[1].high !== null && next[0].low < next[1].high) cost += 4;
    return {state: next, cost};
  });
  return voices.map(notes => joinChords(notes, startOf));
}

// Notes that start together become one chord, which ends where the next one
// starts. Short silences between notes come from the touch, not from rests.
// startOf(time) is where the measure starts that a chord ends in.
function joinChords(notes, startOf, isDrums = false) {
  const chords = [...Map.groupBy(notes, note => note.start).values()].map(own => ({start: own[0].start, end: lengthOf(own), pitches: own.map(note => note.pitch)}));
  chords.forEach((chord, i) => {
    const zero = startOf(isDrums ? chord.start : chord.end - 1), next = chords[i + 1]?.start ?? zero + Math.ceil((chord.end - zero) / QUARTER) * QUARTER;
    if (isDrums) chord.end = Math.min(next, zero + (Math.floor((chord.start - zero) / QUARTER) + 1) * QUARTER);
    else if (chord.end > next || (next - chord.end <= EIGHTH && (chord.end - chord.start) * 3 >= (next - chord.start) * 2)) chord.end = next;
    else chord.end = zero + tidyEnd({start: chord.start - zero, end: chord.end - zero}, next - zero);
  });
  return chords;
}

// A note that ends near an eighth or a quarter ends there: what follows is then
// one clear rest.
function tidyEnd({start, end}, next) {
  if (end % 3) return end;       // inside a triplet
  for (const [step, share] of [[QUARTER, 4], [EIGHTH, start % EIGHTH ? 4 : 1]]) {
    const near = Math.round(end / step) * step, change = Math.abs(near - end);
    if (near > start && near <= next && change <= 12 && change * share <= end - start) return near;
  }
  return end;
}

// ---- Writing ----

const VALUES = [];
for (let value = WHOLE * 2; value >= 3; value /= 2) VALUES.push(value * 1.5, value);
const written = units => fraction(units, WHOLE);

// Splits a note where a reader needs to see the beat. Times count from the
// start of the measure.
function split(start, end, time) {
  const beat = beatOf(time), [beats] = time, half = !isCompound(time) && beats % 2 === 0 && beats > 2 ? beats * WHOLE / time[1] / 2 : null;
  const reads = to => {
    if (Math.floor(start / beat) === Math.ceil(to / beat) - 1) return true;
    const overHalf = half && start < half && to > half;
    if (start % beat === 0) return !overHalf || start === 0 || to - start <= 2 * beat;
    return !isCompound(time) && !overHalf && start % EIGHTH === 0 && to - start === QUARTER;
  };
  const parts = [];
  while (start < end) {
    const value = VALUES.find(units => start + units <= end && Number.isInteger(units) && reads(start + units)) ?? 3;
    parts.push([start, start + value]);
    start += value;
  }
  return parts;
}

// The events of one voice in one measure. `write(from, to, chord, tuplet)`
// makes one; `chord` is null for a rest.
function writeVoice(chords, measure, write) {
  const {start: zero, end: limit, time} = measure;
  const pieces = [];
  let at = zero;
  for (const chord of chords) {
    const from = Math.max(chord.start, zero), to = Math.min(chord.end, limit);
    if (from > at) pieces.push([at, from, null]);
    pieces.push([from, to, chord]);
    at = to;
  }
  if (at < limit) pieces.push([at, limit, null]);
  // Quarters with a triplet in this voice are units of their own.
  const bent = new Set(pieces.flatMap(([from, to]) => [from, to]).filter(point => (point - zero) % 3).map(point => Math.floor((point - zero) / QUARTER)));
  const cuts = [...bent].flatMap(cell => [cell * QUARTER, (cell + 1) * QUARTER]);
  for (const [from, to, chord] of pieces) {
    const edges = [...new Set([from - zero, ...cuts.filter(cut => cut > from - zero && cut < to - zero), to - zero])].sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) {
      const [a, b] = [edges[i - 1], edges[i]], cell = Math.floor(a / QUARTER);
      if (bent.has(cell)) {
        // Three in the time of two: 16 units are written as an eighth, 24.
        for (let left = b - a, here = a; left > 0;) {
          const value = [32, 24, 16, 8].find(units => units <= left);
          write(here + zero, here + value + zero, chord, written(value * 1.5), cell);
          here += value;
          left -= value;
        }
      } else if (chord) for (const [p, q] of split(a, b, time)) write(p + zero, q + zero, chord, written(q - p), null);
      else {
        let here = a;
        for (const value of restDurations(written(a), written(b), time)) {
          const units = value[0] * WHOLE / value[1];
          write(here + zero, here + units + zero, null, value, null);
          here += units;
        }
      }
    }
  }
}

// Returns {document, missing, far, count}. options: {title, key: {key, minor} or
// null for the one of the file, grid, triplets, tracks: [{use, name, staves}]}.
export function writeMidi({file, tracks: known}, options) {
  const scale = scaleOf(file), chosen = file.tracks.map((track, i) => ({...track, ...known[i], ...options.tracks?.[i], notes: track.notes})).filter(track => track.use !== false);
  if (!chosen.length) throw new Error("choose at least one track");
  const {grid = 12, triplets = true} = options, missing = new Set();
  const until = Math.max(...chosen.flatMap(track => track.notes.map(note => note.end))) * scale;
  const measures = planMeasures(file, scale, until - grid / 2, options.key ?? null);
  const document = createDocument(), next = {};
  const id = prefix => prefix + (next[prefix] = (next[prefix] ?? 0) + 1);
  document.parts = [];
  document.measures = measures.map(({time, key, start, end, showTime, showKey, irregular}) => ({id: id("m"), ...(showTime && {time}), ...(showKey && {key}),
    ...(irregular && {length: written(end - start)})}));
  const startOf = time => (measures.findLast(measure => measure.start <= time) ?? measures[0]).start;
  let far = 0, count = 0;

  function writeStaff(notes, staff, isDrums) {
    const voices = isDrums ? [joinChords(notes, startOf, true)] : divideVoices(notes, startOf);
    voices.forEach((chords, v) => {
      const tied = new Map();       // chord -> the notes of its last event
      let first = 0;
      measures.forEach((measure, m) => {
        while (first < chords.length && chords[first].end <= measure.start) first++;
        const here = [];
        for (let i = first; i < chords.length && chords[i].start < measure.end; i++) here.push(chords[i]);
        if (!here.length) return;
        const events = [], groups = new Map();
        writeVoice(here, measure, (from, to, chord, dur, cell) => {
          const event = {id: id("e"), dur};
          if (cell !== null) {
            if (!groups.has(cell)) groups.set(cell, id("u"));
            Object.assign(event, {ratio: [2, 3], tuplet: groups.get(cell)});
          }
          if (!chord) Object.assign(event, {rest: true}, v && {hidden: true});
          else {
            event.notes = (isDrums ? chord.pitches.toReversed().map(drumPlace) : spellChord(chord.pitches, measure.key, measure.minor)).map(name => ({id: id("n"), ...name}));
            const before = tied.get(chord);
            before?.forEach((note, i) => document.spans.push({id: id("x"), type: "tie", from: note.id, to: event.notes[i].id}));
            tied.set(chord, event.notes);
          }
          events.push(event);
        });
        document.voices.push({id: id("v"), measure: document.measures[m].id, staff, voice: v + 1, events});
      });
    });
  }
  function addPart(track, staves) {
    document.parts.push({id: id("p"), name: track.name.trim().slice(0, 60), staves: staves.map((notes, i) => ({id: id("s"), clef: track.drums ? "percussion" : clefFor(notes, i)}))});
    staves.forEach((notes, i) => writeStaff(notes, document.parts.at(-1).staves[i].id, track.drums));
  }

  const ready = chosen.map(track => {
    // The written range starts at C0.
    const inRange = track.notes.filter(note => note.pitch >= 12);
    if (inRange.length < track.notes.length) missing.add("notes below the piano");
    const result = toGrid(inRange, scale, measures, {grid, triplets});
    far += result.far;
    count += inRange.length;
    return {track, notes: result.notes};
  });
  ready.forEach(({track, notes}, i) => {
    if (track.staves === "lower" && i) return;
    const lower = ready[i + 1]?.track.staves === "lower" ? ready[i + 1] : null;
    addPart(track, lower ? [notes, lower.notes] : track.staves === "two" ? divideHands(notes) : [notes]);
  });

  const marks = tempoMarks(file, scale, measures, missing).map(({measure, ...mark}) => ({id: id("k"), type: "tempo", measure: document.measures[measure].id,
    staff: document.parts[0].staves[0].id, onset: [0, 1], ...mark}));
  if (marks.length) document.marks = marks;
  if (document.parts.length > 1) document.style.partNames = "first";
  if (document.parts.flatMap(part => part.staves).length > 3) document.style.staffHeight = document.parts.flatMap(part => part.staves).length > 7 ? 5 : 6;
  if (file.pedal) missing.add("pedal");
  missing.add("loudness of the notes");
  return {document, missing: [...missing], far, count};
}

// A left hand has the bass clef unless it stays high.
const clefFor = (notes, isLeft) => !notes.length ? isLeft ? "F4" : "G2" : average(notes.map(note => note.pitch)) >= (isLeft ? MIDDLE + 5 : MIDDLE - 3) ? "G2" : "F4";
function drumPlace(pitch) {
  const [step, octave] = DRUM_PLACES[pitch] ?? "B4";
  return {step, alter: 0, octave: Number(octave)};
}

// One mark for each measure where the tempo really changes.
function tempoMarks(file, scale, measures, missing) {
  const marks = [];
  let shown = null;
  measures.forEach(({start, end, time}, measure) => {
    const inside = file.tempos.filter(item => { const at = Math.round(item.time * scale); return at >= start && at < end; });
    const first = inside.find(item => Math.round(item.time * scale) - start < QUARTER) ?? null;
    if (inside.length > (first ? 1 : 0)) missing.add("tempo changes inside a measure");
    if (!first || (shown && Math.abs(first.bpm / shown - 1) < 0.04)) return;
    shown = first.bpm;
    const beat = isCompound(time) ? fraction(3, time[1]) : [1, 4];
    marks.push({measure, beat, bpm: Math.max(1, Math.min(1000, Math.round(first.bpm / (4 * beat[0] / beat[1]))))});
  });
  return marks;
}
