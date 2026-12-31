// A document as MusicXML 4.0, partwise. MuseScore is the program to agree
// with: voices 1 to 4 belong to the first staff of a part and 5 to 8 to the
// second, titles are in <work>, and no page positions are given for texts.
import {compare, notated, subtract} from "../model/fraction.js";
import {clefFinder, soundsOf, staffList, timeline, voiceFinder} from "../model/music.js";
import {interpret, restRuns, stubPointsRight} from "../layout/music/interpret.js";
import {readChord} from "./chords.js";
import {el, writeXml} from "./xml.js";

const ZERO = [0, 1];
const TYPES = {"2/1": "breve", "1/1": "whole", "1/2": "half", "1/4": "quarter", "1/8": "eighth"};
const typeName = ([n, d]) => TYPES[`${n}/${d}`] ?? `${d}${d % 10 === 2 ? "nd" : "th"}`;
const ACCIDENTALS = {accidentalFlat: "flat", accidentalNatural: "natural", accidentalSharp: "sharp", accidentalDoubleSharp: "double-sharp", accidentalDoubleFlat: "flat-flat"};
const ARTICULATIONS = {staccato: "staccato", tenuto: "tenuto", accent: "accent", marcato: "strong-accent"};
const ORNAMENTS = {trill: "trill-mark", "short-trill": "inverted-mordent", mordent: "mordent", turn: "turn", "inverted-turn": "inverted-turn"};
const CLEFS = {G2: ["G", 2], F4: ["F", 4], C3: ["C", 3], C4: ["C", 4], percussion: ["percussion", null]};
const DYNAMICS = new Set(["p", "pp", "ppp", "pppp", "ppppp", "pppppp", "f", "ff", "fff", "ffff", "fffff", "ffffff", "mp", "mf", "sf", "sfp", "sfpp", "fp",
  "rf", "rfz", "sfz", "sffz", "fz", "n", "pf", "sfzp"]);

const gcd = (a, b) => b ? gcd(b, a % b) : a;
// `rank` orders grace notes around their note.
const isBefore = (a, b) => a.measure - b.measure || compare(a.onset, b.onset) || (a.rank ?? 0) - (b.rank ?? 0);

// The order in the file: in a measure, one staff and voice after the other.
const inFile = (a, b) => a.measure - b.measure || a.row - b.row || (a.voice ?? 0) - (b.voice ?? 0) || isBefore(a, b);

// Numbers that tell slurs or hairpins apart while they overlap, both in the
// file and in time.
function numbered(spans) {
  const ends = [], result = new Map();
  const later = (order, a, b) => a && order(a, b) > 0 ? a : b;
  for (const {id, from, to} of spans.toSorted((a, b) => inFile(a.from, b.from))) {
    let number = ends.findIndex(last => inFile(last.file, from) < 0 && isBefore(last.time, from) < 0);
    if (number < 0) number = ends.length;
    ends[number] = {file: later(inFile, ends[number]?.file, to), time: later(isBefore, ends[number]?.time, to)};
    result.set(id, number + 1);
  }
  return result;
}

const writtenAs = dur => {
  const {base, dots} = notated(dur);
  return [el("type", {}, typeName(base)), ...Array.from({length: dots}, () => el("dot"))];
};

// The beams of one note, a level for each flag.
function beamsOf(planned) {
  if (!planned?.beam) return [];
  const i = planned.beam.indexOf(planned), flags = at => planned.beam[at]?.flags ?? 0;
  return Array.from({length: planned.flags}, (_, k) => {
    const before = flags(i - 1) > k, after = flags(i + 1) > k;
    return el("beam", {number: k + 1}, before ? after ? "continue" : "end" : after ? "begin" : stubPointsRight(planned) ? "forward hook" : "backward hook");
  });
}

const byRole = (document, role) => document.freeItems.find(item => item.role === role && item.text.trim())?.text.replace(/\s*\n\s*/g, " ").trim() ?? null;

export function writeMusicXml(document) {
  const {measures, ties} = interpret(document);
  const longRests = new Map(restRuns(document, measures).map(({from, to}) => [from, to - from + 1]));
  const staves = staffList(document), find = voiceFinder(document), clefs = clefFinder(document);
  const marks = document.marks ?? [];
  const tieStarts = new Set(ties.map(tie => tie.from)), tieStops = new Set(ties.map(tie => tie.to));

  // Divisions of a quarter note in which every moment is a whole number.
  let divisions = 1;
  const fit = ([, d]) => { const need = d / gcd(d, 4); divisions = divisions / gcd(divisions, need) * need; };
  for (const {length} of measures) fit(length);
  for (const item of [...marks, ...document.clefs ?? []]) { fit(item.onset); if (item.until) fit(item.until.onset); }
  for (const voice of document.voices) for (const {onset, duration} of timeline(voice.events, ZERO)) { fit(onset); fit(duration); }
  const ticks = ([n, d]) => n * 4 * divisions / d;

  const indexOf = new Map(measures.map(({id}, i) => [id, i])), rowOf = new Map(staves.map(({id}, i) => [id, i]));
  // Where every event is, to order the ends of slurs.
  const places = new Map();
  measures.forEach((measure, index) => staves.forEach((staff, row) => [1, 2, 3, 4].forEach(number => {
    const voice = find(measure.id, staff.id, number);
    for (const {event, onset, end} of timeline(voice?.events ?? [], measure.length)) {
      const place = {measure: index, row, voice: number, onset, end, id: event.id};
      // Grace notes have places of their own: slurs start and end there.
      soundsOf(event).forEach((sound, i, all) => {
        for (const name of [sound.id, ...(sound.notes ?? []).map(note => note.id)]) places.set(name, {...place, id: sound.id, rank: i - all.indexOf(event)});
      });
    }
  })));

  const drawPart = (part, first) => {
    const rows = part.staves.map((_, i) => first + i);
    const slurs = document.spans.filter(span => span.type === "slur").map(span => ({...span, from: places.get(span.from), to: places.get(span.to)}))
      .filter(({from, to}) => rows.includes(from.row) && rows.includes(to.row) && isBefore(from, to) < 0);
    const wedges = marks.filter(mark => mark.until && rows.includes(rowOf.get(mark.staff))).map(({id, type, staff, measure, onset, until}) =>
      ({id, type, from: {row: rowOf.get(staff), measure: indexOf.get(measure), onset}, to: {row: rowOf.get(staff), measure: indexOf.get(until.measure), onset: until.onset}}));
    const slurNumbers = numbered(slurs), wedgeNumbers = numbered(wedges);
    const slursAt = new Map();
    for (const {id, from, to, side} of slurs) for (const [place, type] of [[to, "stop"], [from, "start"]])
      slursAt.set(place.id, [...slursAt.get(place.id) ?? [], el("slur", {type, number: slurNumbers.get(id), ...(type === "start" && side && {placement: side === "up" ? "above" : "below"})})]);
    const slursOf = sound => slursAt.get(sound.id) ?? [];
    const words = new Map();     // verses in which a word goes on

    return measures.map((measure, index) => {
      const {measure: own, clefs: clefsHere} = measure, before = measures[index - 1], next = measures[index + 1];
      const items = [];
      if (before?.measure.break) items.push(el("print", {[`new-${before.measure.break}`]: "yes"}));
      const ending = own.ending && String(own.ending);
      if (own.repeatStart || (ending && ending !== String(before?.measure.ending)))
        items.push(el("barline", {location: "left"}, own.repeatStart && el("bar-style", {}, "heavy-light"),
          ending && ending !== String(before?.measure.ending) && el("ending", {number: own.ending.join(", "), type: "start"}, own.ending.map(n => `${n}.`).join(" ")),
          own.repeatStart && el("repeat", {direction: "forward"})));
      const changed = rows.filter(row => !index || clefsHere[row].start !== clefs.at(before.id, staves[row].id, before.length));
      const clef = (row, name) => el("clef", {number: row - first + 1}, el("sign", {}, CLEFS[name][0]), CLEFS[name][1] && el("line", {}, CLEFS[name][1]));
      const attributes = [!index && el("divisions", {}, divisions), (!index || measure.showKey) && el("key", {}, el("fifths", {}, measure.key)),
        measure.showTime && el("time", {}, el("beats", {}, measure.time[0]), el("beat-type", {}, measure.time[1])),
        !index && rows.length > 1 && el("staves", {}, rows.length), ...changed.map(row => clef(row, clefsHere[row].start)),
        longRests.has(index) && el("measure-style", {}, el("multiple-rest", {}, longRests.get(index)))].filter(Boolean);
      if (attributes.length) items.push(el("attributes", {}, ...attributes));

      let cursor = ZERO;
      const go = to => {
        const distance = ticks(subtract(to, cursor));
        if (distance) items.push(el(distance > 0 ? "forward" : "backup", {}, el("duration", {}, Math.abs(distance))));
        cursor = to;
      };
      for (const row of rows) {
        const staff = staves[row], number = row - first + 1;
        const offsetOf = (onset, from) => compare(onset, from) ? el("offset", {}, ticks(subtract(onset, from))) : null;
        const signs = [];      // {onset, write(from)}
        const direction = (onset, placement, content, sound = null) => signs.push({onset, write: from =>
          el("direction", {placement, ...(placement === "above" && {directive: "yes"})}, ...content.map(item => el("direction-type", {}, item)), offsetOf(onset, from), el("staff", {}, number), sound && el("sound", sound))});
        for (const {id, type, from, to} of wedges) if (from.row === row) {
          if (to.measure === index) direction(to.onset, "below", [el("wedge", {type: "stop", number: wedgeNumbers.get(id)})]);
          if (from.measure === index) direction(from.onset, "below", [el("wedge", {type, number: wedgeNumbers.get(id)})]);
        }
        for (const mark of marks.filter(mark => mark.measure === measure.id && mark.staff === staff.id && !mark.until)) {
          const {onset} = mark;
          if (mark.type === "dynamic") direction(onset, "below", [el("dynamics", {}, DYNAMICS.has(mark.text) ? el(mark.text) : el("other-dynamics", {}, mark.text))]);
          else if (mark.type === "direction") direction(onset, "below", [el("words", {"font-style": "italic"}, mark.text)]);
          else if (mark.type === "tempo") {
            const {base, dots} = mark.beat ? notated(mark.beat) : {};
            direction(onset, "above", [mark.text && el("words", {"font-weight": "bold"}, mark.text),
              mark.beat && el("metronome", {}, el("beat-unit", {}, typeName(base)), ...Array.from({length: dots}, () => el("beat-unit-dot")), el("per-minute", {}, mark.bpm))].filter(Boolean),
              mark.beat && {tempo: Math.round(mark.bpm * mark.beat[0] * 4 / mark.beat[1] * 1000) / 1000});
          } else {
            const chord = readChord(mark.text);
            signs.push({onset, write: from => el("harmony", {}, el("root", {}, el("root-step", {}, chord?.root ?? "C"), chord?.alter ? el("root-alter", {}, chord.alter) : null),
              el("kind", {text: chord ? chord.suffix : mark.text}, chord ? chord.kind : "none"),
              chord?.bass && el("bass", {}, el("bass-step", {}, chord.bass), chord.bassAlter ? el("bass-alter", {}, chord.bassAlter) : null),
              offsetOf(onset, from), el("staff", {}, number))});
          }
        }
        signs.sort((a, b) => compare(a.onset, b.onset));
        const flush = (from, until) => { while (signs.length && (!until || compare(signs[0].onset, until) < 0)) items.push(signs.shift().write(from)); };

        // Clefs that change inside the measure stand where they begin.
        for (const {onset, clef: name} of clefsHere[row].inside) { go(onset); items.push(el("attributes", {}, clef(row, name))); }
        let written = false;
        for (const voiceNumber of [1, 2, 3, 4]) {
          const voice = find(measure.id, staff.id, voiceNumber);
          if (!voice?.events.length && (voiceNumber > 1 || [2, 3, 4].some(other => find(measure.id, staff.id, other)))) continue;
          go(ZERO);
          const label = el("voice", {}, (row - first) * 4 + voiceNumber), staffLabel = rows.length > 1 && el("staff", {}, number);
          const rest = (duration, whole) => el("note", {}, el("rest", whole ? {measure: "yes"} : {}), el("duration", {}, ticks(duration)), label, staffLabel);
          if (!voice?.events.length) {
            flush(ZERO, measure.length);
            items.push(rest(measure.length, true));
            cursor = measure.length;
            written = true;
            continue;
          }
          const list = timeline(voice.events, measure.length);
          list.forEach(({event, onset, duration, end}, i) => {
            go(onset);
            if (!written) flush(onset, end);
            cursor = end;
            if (event.rest === "measure") { items.push(rest(duration, true)); return; }
            const actual = event.ratio && (event.count ?? event.ratio[1]);
            const timing = writtenAs(event.dur);
            const change = event.ratio && el("time-modification", {}, el("actual-notes", {}, actual), el("normal-notes", {}, actual * event.ratio[0] / event.ratio[1]));
            const notations = [];
            if (event.tuplet) {
              if (list[i + 1]?.event.tuplet !== event.tuplet) notations.push(el("tuplet", {type: "stop"}));
              if (list[i - 1]?.event.tuplet !== event.tuplet) notations.push(el("tuplet", {type: "start"}));
            }
            notations.push(...slursOf(event));
            const signs = (event.articulations ?? []).filter(name => ARTICULATIONS[name]);
            if (signs.length) notations.push(el("articulations", {}, ...signs.map(name => el(ARTICULATIONS[name]))));
            const ornaments = [...(event.articulations ?? []).filter(name => ORNAMENTS[name]).map(name => el(ORNAMENTS[name])),
              ...event.trillLine ? ["start", "stop"].map(type => el("wavy-line", {type})) : [], event.tremolo && el("tremolo", {type: "single"}, event.tremolo)].filter(Boolean);
            if (ornaments.length) notations.push(el("ornaments", {}, ...ornaments));
            if (event.articulations?.includes("fermata")) notations.push(el("fermata", {type: "upright"}));
            if (event.rest) {
              items.push(el("note", event.hidden ? {"print-object": "no"} : {}, el("rest"), el("duration", {}, ticks(duration)), label, ...timing, change, staffLabel,
                notations.length > 0 && el("notations", {}, ...notations)));
              return;
            }
            const planned = measure.staves[row].voices[voiceNumber - 1]?.events.find(item => item.id === event.id);
            const percussion = clefs.at(measure.id, staff.id, onset) === "percussion";
            // The notes of one sound: the event, or a grace note. `kind` is its first element.
            const write = (sound, plan, {kind = null, lasts = null, timing, notations, after = []}) => sound.notes.forEach((note, k) => {
              const accidental = plan?.notes.find(item => item.id === note.id)?.accidental;
              const own = [...tieStops.has(note.id) ? [el("tied", {type: "stop"})] : [], ...tieStarts.has(note.id) ? [el("tied", {type: "start"})] : [],
                ...(k ? [] : notations), note.fingering && el("technical", {}, el("fingering", {}, note.fingering))].filter(Boolean);
              items.push(el("note", {}, kind, k > 0 && el("chord"),
                percussion ? el("unpitched", {}, el("display-step", {}, note.step), el("display-octave", {}, note.octave))
                  : el("pitch", {}, el("step", {}, note.step), note.alter ? el("alter", {}, note.alter) : null, el("octave", {}, note.octave)),
                lasts && el("duration", {}, ticks(lasts)), tieStops.has(note.id) && el("tie", {type: "stop"}), tieStarts.has(note.id) && el("tie", {type: "start"}),
                label, ...timing, accidental && el("accidental", {}, ACCIDENTALS[accidental]), lasts && change, staffLabel,
                ...(k ? [] : beamsOf(plan)), own.length > 0 && el("notations", {}, ...own),
                ...(k ? [] : after)));
            });
            const lyrics = (event.lyrics ?? []).map(({verse, text, hyphen, extend}) => {
              const key = `${row} ${voiceNumber} ${verse}`, goesOn = words.get(key) ?? false;
              words.set(key, Boolean(hyphen));
              return el("lyric", {number: verse}, el("syllabic", {}, hyphen ? goesOn ? "middle" : "begin" : goesOn ? "end" : "single"), el("text", {}, text), extend && el("extend"));
            });
            const graces = (list, attributes) => event[list]?.forEach((small, k) => write(small, planned?.[list][k], {
              kind: el("grace", {...attributes, ...(small.slash && {slash: "yes"})}), timing: writtenAs(small.dur), notations: slursOf(small)}));
            graces("grace", {});
            write(event, planned, {lasts: duration, timing, notations, after: lyrics});
            graces("after", {"steal-time-previous": 50});
          });
          written = true;
        }
        flush(cursor, null);
      }
      if (compare(cursor, measure.length) < 0) go(measure.length);

      const ends = ending && ending !== String(next?.measure.ending);
      const style = own.repeatEnd ? "light-heavy" : {double: "light-light", final: "light-heavy", single: next ? null : "regular"}[own.barline ?? (next ? "single" : "final")];
      if (style || ends) items.push(el("barline", {location: "right"}, style && el("bar-style", {}, style),
        ends && el("ending", {number: own.ending.join(", "), type: own.repeatEnd || style ? "stop" : "discontinue"}),
        own.repeatEnd && el("repeat", {direction: "backward", ...(own.repeatEnd > 2 && {times: own.repeatEnd})})));
      return el("measure", {number: measure.number, ...(own.length && {implicit: "yes"})}, ...items);
    });
  };

  // Lengths of the page are in tenths of a staff space, 40 to a staff.
  const {page, style} = document;
  const tenths = value => Math.round(value * 40 / style.staffHeight * 100) / 100;
  const creators = [["composer", byRole(document, "composer")], ["lyricist", byRole(document, "lyricist")]].filter(([, name]) => name);
  const copyright = byRole(document, "copyright"), title = byRole(document, "title"), subtitle = byRole(document, "subtitle");
  const groups = document.groups ?? [];
  let row = 0;
  const parts = document.parts.map(part => { const measures = drawPart(part, row); row += part.staves.length; return {part, measures}; });
  const score = el("score-partwise", {version: "4.0"},
    (title || subtitle) && el("work", {}, subtitle && el("work-number", {}, subtitle), title && el("work-title", {}, title)),
    el("identification", {}, ...creators.map(([type, name]) => el("creator", {type}, name)), copyright && el("rights", {}, copyright),
      el("encoding", {}, el("software", {}, "GRAFITE Mezzoforte"), ...["accidental", "beam"].map(element => el("supports", {element, type: "yes"})),
        ...["new-page", "new-system"].map(attribute => el("supports", {element: "print", attribute, type: "yes", value: "yes"})))),
    el("defaults", {}, el("scaling", {}, el("millimeters", {}, style.staffHeight), el("tenths", {}, 40)),
      el("page-layout", {}, el("page-height", {}, tenths(page.height)), el("page-width", {}, tenths(page.width)),
        el("page-margins", {type: "both"}, ...["left", "right", "top", "bottom"].map(side => el(`${side}-margin`, {}, tenths(page.margins[side])))))),
    el("part-list", {}, ...parts.flatMap(({part}) => [
      ...groups.flatMap((group, i) => group.from === part.id ? [el("part-group", {number: i + 1, type: "start"}, el("group-symbol", {}, "bracket"), el("group-barline", {}, group.barlines ? "yes" : "no"))] : []),
      el("score-part", {id: part.id}, el("part-name", {}, part.name), part.shortName && el("part-abbreviation", {}, part.shortName)),
      ...groups.flatMap((group, i) => group.to === part.id ? [el("part-group", {number: i + 1, type: "stop"})] : [])])),
    ...parts.map(({part, measures}) => el("part", {id: part.id}, ...measures)));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n${writeXml(score)}`;
}
