// Turns a .mezzo file into MEI, to compare our layout with Verovio's.
//
//     node tools/to_mei.mjs score.mezzo score.mei
//
// A development tool, not an export. It leaves out free text, chord symbols,
// brackets, hyphens between syllables, and repeats, clef changes, and changes of time or key after the
// first measure.
import {readFileSync, writeFileSync} from "node:fs";
import {parseDocument} from "../web/model/document.js";
import {compare} from "../web/model/fraction.js";
import {interpret} from "../web/layout/music/interpret.js";

const [input, output] = process.argv.slice(2);
if (!output) { console.error("Usage: node tools/to_mei.mjs score.mezzo score.mei"); process.exit(1); }
const document = parseDocument(readFileSync(input, "utf8"));
const {staves, measures} = interpret(document);
const escape = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const ACCIDENTALS = {"-2": "ff", "-1": "f", 0: "n", 1: "s", 2: "x"};
const ARTICULATIONS = {staccato: "stacc", tenuto: "ten", accent: "acc", marcato: "marc"};
const CLEFS = {G2: ["G", 2], F4: ["F", 4], C3: ["C", 3], C4: ["C", 4], percussion: ["perc", 3]};

function drawEvent({event, base, dots, notes, measureRest}) {
  if (!event || event.hidden) return `<space dur="4"/>`;
  if (measureRest) return `<mRest xml:id="${event.id}"/>`;
  const length = `dur="${base[1] / base[0]}"${dots ? ` dots="${dots}"` : ""}`;
  if (event.rest) return `<rest xml:id="${event.id}" ${length}/>`;
  const signs = (event.articulations ?? []).map(name => ARTICULATIONS[name]).filter(Boolean).join(" ");
  const common = `${length}${signs ? ` artic="${signs}"` : ""}`;
  const syllables = (event.lyrics ?? []).map(lyric => `<verse n="${lyric.verse}"><syl${lyric.extend ? ' con="u"' : ""}>${escape(lyric.text)}</syl></verse>`).join("");
  const single = notes.length === 1;
  const heads = notes.map(({note, accidental}) => {
    const alter = accidental !== null && accidental !== undefined ? `accid="${ACCIDENTALS[note.alter]}"` : note.alter ? `accid.ges="${ACCIDENTALS[note.alter]}"` : "";
    return `<note xml:id="${single ? event.id : note.id}" pname="${note.step.toLowerCase()}" oct="${note.octave}" ${single ? common : ""} ${alter}>${single ? syllables : ""}</note>`;
  }).join("");
  return single ? heads : `<chord xml:id="${event.id}" ${common}>${heads}${syllables}</chord>`;
}

function drawVoice({events}) {
  let result = "";
  events.forEach((item, i) => {
    const {event} = item, previous = events[i - 1], next = events[i + 1];
    if (event?.tuplet && event.tuplet !== previous?.event?.tuplet)
      result += `<tuplet num="${event.count ?? event.ratio[1]}" numbase="${(event.count ?? event.ratio[1]) * event.ratio[0] / event.ratio[1]}">`;
    if (item.beam?.[0] === item) result += "<beam>";
    result += drawEvent(item);
    if (item.beam?.at(-1) === item) result += "</beam>";
    if (event?.tuplet && event.tuplet !== next?.event?.tuplet) result += "</tuplet>";
  });
  return result;
}

const body = measures.map((measure, index) => {
  const {id, time} = measure;
  const layers = measure.staves.map((staff, i) => `<staff n="${i + 1}">${staff.voices.map((voice, v) =>
    `<layer n="${v + 1}">${drawVoice(voice)}</layer>`).join("")}</staff>`).join("");
  let signs = "";
  const here = new Set();
  measure.staves.forEach((staff, i) => staff.voices.forEach(({events}) => events.forEach(({event}) => {
    if (!event) return;
    here.add(event.id);
    if (event.articulations?.includes("fermata")) signs += `<fermata startid="#${event.id}" place="above"/>`;
    const part = staves[i].part.staves, below = part.length > 1 && part.at(-1).id === staves[i].id;
    for (const note of event.notes ?? []) if (note.fingering)
      signs += `<fing startid="#${event.id}" place="${below ? "below" : "above"}">${escape(note.fingering)}</fing>`;
  })));
  for (const span of document.spans) {
    if (!here.has(span.from)) continue;
    const ends = `startid="#${span.from}" endid="#${span.to}"`;
    if (span.type === "slur") signs += `<slur ${ends}/>`;
  }
  for (const span of document.spans.filter(item => item.type === "tie")) {
    const owner = key => document.voices.flatMap(voice => voice.events).find(event => event.notes?.some(note => note.id === key));
    const from = owner(span.from), to = owner(span.to);
    const name = (event, note) => event.notes.length === 1 ? event.id : note;
    if (here.has(from.id)) signs += `<tie startid="#${name(from, span.from)}" endid="#${name(to, span.to)}"/>`;
  }
  for (const mark of document.marks ?? []) {
    if (mark.measure !== id || compare(mark.onset, measure.length) >= 0) continue;
    if (mark.until) {
      const last = measures.findIndex(item => item.id === mark.until.measure), first = measures.findIndex(item => item.id === id);
      signs += `<hairpin form="${mark.type === "crescendo" ? "cres" : "dim"}" place="below" staff="${staves.findIndex(staff => staff.id === mark.staff) + 1}" ` +
        `tstamp="${1 + time[1] * mark.onset[0] / mark.onset[1]}" tstamp2="${last - first}m+${1 + measures[last].time[1] * mark.until.onset[0] / mark.until.onset[1]}"/>`;
      continue;
    }
    const at = `staff="${staves.findIndex(staff => staff.id === mark.staff) + 1}" tstamp="${1 + time[1] * mark.onset[0] / mark.onset[1]}"`;
    if (mark.type === "dynamic") signs += `<dynam ${at} place="below">${mark.text}</dynam>`;
    if (mark.type === "direction") signs += `<dir ${at} place="below">${escape(mark.text)}</dir>`;
    if (mark.type === "tempo") signs += `<tempo ${at} place="above">${escape([mark.text, mark.bpm && `(${mark.bpm})`].filter(Boolean).join(" "))}</tempo>`;
  }
  return `<measure n="${measure.number}"${index === measures.length - 1 ? ' right="end"' : ""}>${layers}${signs}</measure>`;
}).join("\n");

let number = 0;
const groups = document.parts.map(part => `<staffGrp${part.staves.length > 1 ? ' symbol="brace" bar.thru="true"' : ""}>` +
  `<label>${escape(part.name)}</label>${part.staves.map(({clef}) => `<staffDef n="${++number}" lines="5" clef.shape="${CLEFS[clef][0]}" clef.line="${CLEFS[clef][1]}"/>`).join("")}</staffGrp>`).join("");
const {time: [beats, unit], key} = measures[0];
writeFileSync(output, `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei" meiversion="5.0"><meiHead><fileDesc><titleStmt><title/></titleStmt><pubStmt/></fileDesc></meiHead>
<music><body><mdiv><score><scoreDef meter.count="${beats}" meter.unit="${unit}" keysig="${key ? Math.abs(key) + (key > 0 ? "s" : "f") : "0"}"><staffGrp>${groups}</staffGrp></scoreDef>
<section>${body}</section></score></mdiv></body></music></mei>
`);
