import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {crc32, deflateRawSync, inflateSync} from "node:zlib";
import {parseDocument, validateDocument} from "../web/model/document.js";
import {diatonic} from "../web/model/music.js";
import {fraction} from "../web/model/fraction.js";
import {applyOperations} from "../web/model/operations.js";
import {History} from "../web/model/history.js";
import {readChord, writeChord} from "../web/exchange/chords.js";
import {readMusicXml} from "../web/exchange/musicxml-read.js";
import {writeMusicXml} from "../web/exchange/musicxml-write.js";
import {readMxl} from "../web/exchange/mxl.js";
import {decodeText, el, parseXml, writeXml} from "../web/exchange/xml.js";
import * as measures from "../web/editor/measures.js";
import {extractPart, partLabel} from "../web/editor/parts.js";
import {layoutDocument} from "../web/layout/layout.js";
import {writePdf} from "../web/render/pdf.js";
import {pageToFile} from "../web/render/svg.js";
import {decorate, deepFreeze, pianoScore, randomSource, read, score, textItem, twoVoices} from "./helpers.js";

const sample = name => deepFreeze(parseDocument(read(`../web/samples/${name}.mezzo`)));
const roundTrip = document => readMusicXml(writeMusicXml(document));
// The music without ids: what an exchange has to keep.
function music(document) {
  const staves = document.parts.flatMap(part => part.staves), row = id => staves.findIndex(staff => staff.id === id);
  const index = new Map(document.measures.map((measure, i) => [measure.id, i]));
  // The last barline is final without saying so.
  const last = document.measures.length - 1;
  const names = new Map(), voices = [];
  // Silence is not stored: a voice of rests only counts as empty.
  for (const voice of document.voices.filter(voice => voice.events.some(event => event.notes || event.articulations)).toSorted((a, b) => index.get(a.measure) - index.get(b.measure) || row(a.staff) - row(b.staff) || a.voice - b.voice)) {
    const place = `${index.get(voice.measure)} ${row(voice.staff)} ${voice.voice}`;
    let tuplet = 0, before = null;
    voices.push([place, voice.events.map((event, i) => {
      names.set(event.id, `${place} ${i}`);
      const {id: _, notes, tuplet: group, grace, after, ...rest} = event;
      const small = (list, name) => list && {[name]: list.map(({id, notes, ...item}, k) => {
        names.set(id, `${place} ${i} ${name} ${k}`);
        return {...item, notes: notes.map(({id, ...note}) => note)};
      })};
      if (group && group !== before) tuplet++;
      before = group;
      return {...rest, ...small(grace, "grace"), ...small(after, "after"), ...(group && {tuplet}), ...(notes && {notes: notes.toSorted((a, b) => diatonic(a) - diatonic(b)).map(({id, ...note}) => {
        names.set(id, `${place} ${i} ${note.step}${note.octave}`);
        return note;
      })})};
    })]);
  }
  const plain = list => (list ?? []).map(({id: _, offset: __, until, ...item}) => JSON.stringify({...item, ...(until && {until: `${index.get(until.measure)} ${until.onset}`}), measure: index.get(item.measure), staff: row(item.staff)})).sort();
  return {
    parts: document.parts.map(({name, shortName, staves}) => ({name, shortName, clefs: staves.map(staff => staff.clef)})),
    measures: document.measures.map(({id: _, barline, ...measure}, i) => ({...measure, ...(i === 0 && {key: measure.key ?? 0}), ...(barline && !(i === last && barline === "final") && {barline})})),
    voices, marks: plain(document.marks), clefs: plain(document.clefs),
    spans: document.spans.map(({type, from, to, side}) => `${type} ${names.get(from)} > ${names.get(to)} ${side ?? ""}`).sort(),
    groups: (document.groups ?? []).map(({from, to, barlines}) => [from, to, barlines]),
    texts: document.freeItems.filter(item => item.role !== "free").map(item => `${item.role} ${item.text}`).sort(),
    page: document.page, staffHeight: document.style.staffHeight,
  };
}
const same = document => { const {document: back, missing} = roundTrip(document); assert.deepEqual([music(back), missing], [music(document), []]); return back; };

test("XML is read and written", () => {
  const root = parseXml('\uFEFF<?xml version="1.0"?><!DOCTYPE a PUBLIC "x" "y" [<!ENTITY z "q">]><!-- no --><a b="1 &amp; 2"><c/>t&#233;&#x4E;<![CDATA[<&]]><d e=\'"\'>x</d></a>\n');
  assert.deepEqual([root.attributes.b, root.text, root.find("d").attributes.e, root.value("d"), root.find("c/d")], ["1 & 2", "téN<&", '"', "x", null]);
  for (const wrong of ["", "x", "<a>", "<a></b>", "<a/><b/>", "<a b=1/>", "<a", "<".repeat(9)]) assert.throws(() => parseXml(wrong), /not valid XML/, wrong);
  assert.throws(() => parseXml("<a>".repeat(300)), /nested/);
  assert.equal(writeXml(el("a", {b: '"<', c: undefined}, null, el("d", {}, "x & \u0001y"), el("e"))), '<a b="&quot;&lt;">\n <d>x &amp; y</d>\n <e/>\n</a>\n');
  const utf16 = Buffer.from("\uFEFF<a>è</a>", "utf16le");
  assert.equal(parseXml(decodeText(new Uint8Array(utf16))).text, "è");
  assert.equal(parseXml(decodeText(new Uint8Array(utf16.swap16()))).text, "è");
  assert.equal(parseXml(decodeText(new Uint8Array(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>è</a>', "latin1")))).text, "è");
});

test("chord symbols keep their text and gain a kind", () => {
  const kind = text => { const chord = readChord(text); return chord && `${chord.root}${chord.alter} ${chord.kind} ${chord.bass ?? "-"}${chord.bassAlter}`; };
  assert.deepEqual(["C", "F#m7/A", "Bbmaj7", "Em7b5", "G7sus4", "C6/9", "D°", "Ab-7/Eb", "N.C."].map(kind),
    ["C0 major -0", "F1 minor-seventh A0", "B-1 major-seventh -0", "E0 half-diminished -0", "G0 other -0", "C0 other -0", "D0 diminished -0", "A-1 minor-seventh E-1", null]);
  assert.equal(writeChord({root: "B", alter: -1, kind: "minor-seventh", bass: "A", bassAlter: -1}), "Bbm7/Ab");
  assert.equal(writeChord({root: "C", kind: "dominant", degrees: [{value: 9, alter: -1, type: "add"}, {value: 5, alter: 1, type: "alter"}]}), "C7b9#5");
});

test("a score comes back from MusicXML with its music", () => {
  for (const name of ["ode-to-joy", "small-study", "small-waltz", "twinkle"]) same(sample(name));
});

test("form, clefs, voices and tuplets come back", () => {
  let document = pianoScore("length=1/4 g4/4|{3:2 c5/8 d5/8 e5/8 } {6:4 c5/16 d5/16 e5/16 c5/16 d5/16 e5/16 } g5/2~|g5/4. a5/8 b5/2|R|key=-3 time=6/8 c5/8 d5/8 eb5/8 f5/4.|c5/2.",
    "r/4|c3/1|c4/4 e4/4 c3/2|c3/1|c3/4. c3/4.|c3/2.");
  const change = operations => { document = applyOperations(document, operations); };
  change(measures.setClef(document, {measure: "m3", staff: "s2", onset: [0, 1]}, "G2"));
  change(measures.setClef(document, {measure: "m3", staff: "s2", onset: [1, 2]}, "F4"));
  change(measures.setRepeatStart(document, "m2", true));
  change(measures.setEnding(document, ["m3"], [1, 2]));
  change(measures.setRepeatEnd(document, "m3", 3));
  change(measures.setEnding(document, ["m4"], [3]));
  change(measures.setBarline(document, "m4", "double"));
  change(measures.setBreak(document, "m4", "page"));
  document.freeItems = [textItem("t1", {role: "title", text: "A & B"}), textItem("t2", {role: "subtitle", text: "Op. 3"}), textItem("t3", {role: "composer", text: "Someone"})];
  assert.deepEqual(validateDocument(document), []);
  // A tuplet of six in the time of four has the ratio of a triplet.
  assert.equal(same(document).voices.find(voice => voice.events.length === 10).events[4].count, 6);
  const two = twoVoices("e5/4 f5/4 g5/2|c5/1", "c4/2 r/2|R");
  two.voices[2].events[1].hidden = true;
  same(two);
  const quartet = structuredClone(sample("ode-to-joy"));
  quartet.parts = [quartet.parts[0], ...["p2", "p3"].map((id, i) => ({id, name: id, shortName: "x", staves: [{id: `s${i + 2}`, clef: "F4"}]}))].map((part, i) => ({...part, id: `p${i + 1}`}));
  quartet.groups = [{id: "g1", from: "p1", to: "p2", barlines: true}];
  same(quartet);
});

test("random music comes back", () => {
  const random = randomSource(31);
  for (let round = 0; round < 60; round++) {
    const hand = low => Array.from({length: 6}, () => {
      const words = [];
      for (let left = 32; left;) {
        const value = [2, 4, 4, 8, 8, 16, 32][random(7)];
        if (32 / value > left) continue;
        if (value === 4 && random(3) === 0) words.push(`{3:2 ${["c", "d", "e"].map(step => `${step}${low}/8`).join(" ")} }`);
        else words.push(random(6) ? `${[..."cdefgab"].filter(() => random(4) === 0).concat("c").filter((step, i, all) => all.indexOf(step) === i)
          .map(step => step + ["", "#", "b", "##", "bb"][random(5)] + low).join("+")}/${value}` : `r/${value}`);
        left -= 32 / value;
      }
      return words.join(" ");
    }).join("|");
    const document = pianoScore(hand(5), hand(3), {key: random(15) - 7});
    for (const voice of document.voices) for (const event of voice.events) event.notes?.sort((a, b) => a.octave - b.octave || "CDEFGAB".indexOf(a.step) - "CDEFGAB".indexOf(b.step));
    const events = document.voices.filter(voice => voice.staff === "s1").flatMap(voice => voice.events).filter(event => event.notes);
    for (let i = 0; i < 3; i++) {
      const from = random(events.length - 1), to = from + 1 + random(events.length - from - 1);
      document.spans.push({id: `z${i}`, type: "slur", from: events[from].id, to: events[to].id});
    }
    document.marks = [0, 1].map(i => {
      const first = random(5), last = first + random(6 - first);
      return {id: `k${i}`, type: i ? "crescendo" : "diminuendo", measure: `m${first + 1}`, staff: "s2", onset: fraction(random(4), 8), until: {measure: `m${last + 1}`, onset: fraction(5 + random(4), 8)}};
    });
    if (round % 2) decorate(document, random);
    assert.deepEqual(validateDocument(document), []);
    same(document);
  }
});

const file = (body, attributes = "<divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef>") =>
  `<score-partwise><part-list><score-part id="P1"><part-name>X</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes>${attributes}</attributes>${body}</measure></part></score-partwise>`;
const note = (step, duration, type, extra = "", before = "") => `<note>${before}<pitch><step>${step}</step><octave>5</octave></pitch><duration>${duration}</duration>${type ? `<type>${type}</type>` : ""}${extra}</note>`;

test("files of other programs", () => {
  // Gaps between voices, a length without a type, grace notes and tremolos.
  const {document, missing} = readMusicXml(file(note("C", 5) + "<forward><duration>3</duration></forward><backup><duration>8</duration></backup><forward><duration>4</duration></forward>" +
    `<note><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>2</voice><type>eighth</type></note>` +
    `<note><pitch><step>D</step><alter>-1</alter><octave>4</octave></pitch><duration>4</duration><voice>2</voice><type>half</type><notations><ornaments><tremolo>3</tremolo></ornaments><articulations><staccato/><staccatissimo/></articulations></notations></note>`));
  const [first, second] = document.voices.map(voice => voice.events);
  assert.deepEqual(first.map(event => event.dur.join("/") + (event.rest ? "r" : "")), ["1/2", "1/8", "1/8r", "1/4r"]);
  assert.equal(document.spans[0].type, "tie");
  assert.deepEqual(second.map(event => [event.dur.join("/"), event.hidden ?? false]), [["1/2", true], ["1/2", false]]);
  assert.deepEqual(second[1].articulations, ["staccato"]);
  assert.deepEqual(missing.sort(), ["some articulations"]);
  assert.deepEqual([second[1].tremolo, second[1].grace.length], [3, 1]);
  // Tempo words, a metronome mark, rehearsal marks and a hairpin over two notes.
  const words = readMusicXml(file(`<direction><direction-type><words>Presto</words></direction-type><sound tempo="180"/></direction><direction><direction-type><rehearsal>A</rehearsal></direction-type></direction>` +
    `<direction><direction-type><wedge type="crescendo"/></direction-type></direction>${note("C", 4, "half")}${note("D", 4, "half")}<direction><direction-type><wedge type="stop"/></direction-type></direction>`)).document;
  assert.deepEqual(words.marks.map(mark => [mark.type, mark.text ?? mark.until.onset]), [["tempo", "Presto"], ["direction", "A"], ["crescendo", [1, 1]]]);
  assert.throws(() => readMusicXml("<score-timewise/>"), /timewise/);
  assert.throws(() => readMusicXml("<html/>"), /not a MusicXML/);
  assert.throws(() => readMusicXml("<score-partwise/>"), /no music/);
  // Breaks of other programs are only their layout.
  assert.equal(readMusicXml(file(`<print new-system="yes"/>${note("C", 8, "whole")}`)).document.measures[0].break, undefined);
});

test("signs moved on the page go back to their note, and loose titles are found", () => {
  const moved = readMusicXml(file(note("C", 4, "half") + `<direction><direction-type><dynamics><p/></dynamics></direction-type><offset>-3</offset></direction>` + note("D", 4, "half") +
    `<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>`).replace("<part-list>", `<credit page="1"><credit-words default-x="600" default-y="1600" justify="center" font-size="24">Rag</credit-words></credit>` +
    `<credit page="1"><credit-words default-x="1100" default-y="1550" justify="right" font-size="12">Someone</credit-words></credit><credit page="1"><credit-words default-x="600" default-y="100" justify="center">All rights</credit-words></credit><part-list>`)).document;
  assert.deepEqual(moved.marks.map(mark => [mark.text, mark.onset]), [["p", [0, 1]], ["f", [1, 1]]]);
  assert.deepEqual(moved.freeItems.map(item => `${item.role} ${item.text}`), ["title Rag", "composer Someone", "copyright All rights"]);
});

test("compressed MusicXML", async () => {
  const zip = (files, method = 8) => {
    const local = [], central = [];
    let at = 0;
    for (const [name, text] of files) {
      const data = Buffer.from(text), packed = method ? deflateRawSync(data) : data, head = Buffer.alloc(30), entry = Buffer.alloc(46);
      head.writeUInt32LE(0x04034B50, 0); head.writeUInt16LE(method, 8); head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26);
      entry.writeUInt32LE(0x02014B50, 0); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
      local.push(head, Buffer.from(name), packed);
      central.push(entry, Buffer.from(name));
      at += 30 + name.length + packed.length;
    }
    const list = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054B50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
    return new Uint8Array(Buffer.concat([...local, list, end]));
  };
  const container = '<container><rootfiles><rootfile full-path="music/score.xml"/></rootfiles></container>', text = file(note("C", 8, "whole"));
  for (const method of [0, 8]) assert.equal(decodeText(await readMxl(zip([["META-INF/container.xml", container], ["other.xml", "<x/>"], ["music/score.xml", text]], method))), text);
  assert.equal(decodeText(await readMxl(zip([["score.xml", text]]))), text);
  assert.equal(await readMxl(new Uint8Array(Buffer.from(text))), null);
  await assert.rejects(readMxl(zip([["a.txt", "x"]])), /without a score/);
  const broken = zip([["score.xml", text]]);
  broken.fill(7, 45, 80);
  await assert.rejects(readMxl(broken), /damaged/);
  await assert.rejects(readMxl(broken.slice(0, 60)), /damaged/);
});

test("a part is a document of its own", () => {
  const document = pianoScore("c5/1|d5/1", "c3/1|d3/1");
  document.parts = [{id: "p1", name: "Violin", staves: [{id: "s1", clef: "G2"}]}, {id: "p2", name: "", staves: [{id: "s2", clef: "F4"}]}];
  document.groups = [{id: "g1", from: "p1", to: "p2", barlines: true}];
  document.measures[0].break = "system";
  document.measures[1].repeatEnd = 2;
  document.spans.push({id: "x1", type: "slur", from: "e1", to: "e2"});
  document.marks = [{id: "k1", type: "tempo", text: "Allegro", measure: "m1", staff: "s1", onset: [0, 1]}, {id: "k2", type: "dynamic", text: "p", measure: "m1", staff: "s1", onset: [0, 1]}];
  document.clefs = [{id: "c1", measure: "m2", staff: "s2", onset: [0, 1], clef: "C4"}];
  document.freeItems = [textItem("t1", {role: "title", text: "Duo"}), textItem("t2")];
  deepFreeze(document);
  const [violin, other] = ["p1", "p2"].map(id => extractPart(document, id));
  for (const part of [violin, other]) { assert.deepEqual(validateDocument(part), []); assert.deepEqual(layoutDocument(part).warnings, []); }
  assert.deepEqual([violin.voices.length, violin.spans.length, violin.marks.length, violin.clefs, violin.freeItems.map(item => item.text)], [2, 1, 2, undefined, ["Duo", "Violin"]]);
  assert.deepEqual([other.voices.length, other.spans.length, other.marks.map(mark => [mark.text, mark.staff]), other.clefs.length], [2, 0, [["Allegro", "s2"]], 1]);
  assert.deepEqual([other.measures[0].break, other.measures[1].repeatEnd, other.groups], [undefined, 2, undefined]);
  assert.equal(partLabel(document, "p2"), "Part 2");
});

test("a PDF holds the pages, the text and only the characters used", async () => {
  const names = {regular: "Regular", bold: "Bold", italic: "Italic", boldItalic: "BoldItalic"};
  const fonts = Object.fromEntries(Object.entries(names).map(([style, name]) => [style, new Uint8Array(readFileSync(new URL(`../web/fonts/LibertinusSerif-${name}.ttf`, import.meta.url)))]));
  const document = structuredClone(sample("piano"));
  document.freeItems.push(textItem("t99", {text: "É 漢"}));
  const {bytes, missing} = await writePdf(layoutDocument(document), fonts, {title: "Città"});
  const text = Buffer.from(bytes).toString("latin1");
  assert.deepEqual(missing, ["漢"]);
  assert.ok(text.startsWith("%PDF-1.7") && text.endsWith("%%EOF\n") && bytes.length < 60_000);
  assert.ok(text.includes("/Count 2") && text.includes("/MediaBox [0 0 595.27559 841.88976]") && text.includes("/Title <FEFF0043"));
  // Every entry of the table points at its object.
  const start = Number(text.match(/startxref\n(\d+)/)[1]), entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)];
  entries.forEach(([, offset], i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, Number(offset))));
  assert.equal(entries.length, (text.match(/ 0 obj\n/g) ?? []).length);
  // The map from glyphs to characters makes the text searchable.
  const streams = [...text.matchAll(/\/Length (\d+) >>\nstream\n/g)].map(match => inflateSync(bytes.subarray(match.index + match[0].length, match.index + match[0].length + Number(match[1]))).toString("latin1"));
  assert.ok(streams.some(stream => stream.includes("beginbfchar") && stream.includes("<00C9>")));
  assert.deepEqual((await writePdf(layoutDocument(document), fonts, {title: "Città"})).bytes, bytes);
});

test("an SVG file holds its fonts", () => {
  const [page] = layoutDocument(sample("twinkle")).pages;
  const root = parseXml(pageToFile(page, {regular: "data:R", bold: "data:B", italic: "data:I", boldItalic: "data:X"}, "A < B"));
  assert.equal(root.value("title"), "A < B");
  assert.ok(root.value("style").includes("data:R") && root.value("style").includes("data:B") && !root.value("style").includes("data:X"));
  assert.equal(root.attributes.width, "210mm");
});

test("the shortest values have their own symbols", () => {
  const document = score(`${Array(4).fill("c5/128").join(" ")} c5/256 r/256 r/128 r/32 r/16 r/8 r/4 r/2`);
  const names = JSON.stringify(layoutDocument(document).pages);
  assert.ok(names.includes("rest128th") && names.includes("rest256th"));
});

test("a file saved while the score changes does not hide the change", () => {
  const history = new History(score("c5/1")), saved = history.document;
  history.commit("Key", measures.setKey("m1", 2));
  history.markSaved(saved);
  assert.equal(history.modified, true);
  history.undo();
  assert.equal(history.modified, false);
});

test("the exchange never touches the browser", () => {
  for (const name of ["exchange/xml.js", "exchange/chords.js", "exchange/mxl.js", "exchange/musicxml-read.js", "exchange/musicxml-write.js", "render/pdf.js", "editor/parts.js"])
    assert.ok(!/\b(window|localStorage|createElement|querySelector|addEventListener|DOMParser)\b/.test(read(`../web/${name}`)), name);
});
