// Reads the bytes of a standard MIDI file into lists of notes. Times stay in
// the units of the file, `division` of them for each quarter.

const NOTE_OFF = 8, NOTE_ON = 9, CONTROL = 11, PROGRAM = 12, PRESSURE = 13;
const PEDAL = 64, DRUMS = 9;

class Reader {
  constructor(bytes, start = 0, end = bytes.length) { Object.assign(this, {bytes, at: start, end}); }
  get done() { return this.at >= this.end; }
  byte() {
    if (this.done) throw new Error("the MIDI file is cut short");
    return this.bytes[this.at++];
  }
  number(count) { let value = 0; while (count--) value = value * 256 + this.byte(); return value; }
  variable() {
    let value = 0, next;
    do { next = this.byte(); value = value * 128 + (next & 127); } while (next & 128);
    return value;
  }
  take(count) {
    if (count > this.end - this.at) throw new Error("the MIDI file is cut short");
    return this.bytes.subarray(this.at, this.at += count);
  }
}

// Old files use the Latin alphabet of their time, newer ones UTF-8.
function textOf(bytes) {
  let text;
  try { text = new TextDecoder("utf-8", {fatal: true}).decode(bytes); } catch { text = new TextDecoder("windows-1252").decode(bytes); }
  return text.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
}

// Returns {division, title, tracks, tempos, times, keys, pedal}. Each track is
// {name, program, drums, notes: [{start, end, pitch, velocity}]}: one for every
// channel of every track of the file.
export function readMidiFile(bytes) {
  const file = new Reader(bytes);
  if (bytes.length < 14 || textOf(file.take(4)) !== "MThd") throw new Error("this is not a MIDI file");
  const header = new Reader(bytes, 8, 8 + file.number(4)), format = header.number(2);
  header.number(2);
  const division = header.number(2);
  if (division & 0x8000 || !division) throw new Error("MIDI files timed in film frames have no measures to read");
  if (format === 2) throw new Error("this MIDI file holds separate patterns, not one piece");
  file.at = header.end;
  const result = {division, title: "", tracks: [], tempos: [], times: [], keys: [], pedal: false};
  let index = 0;
  while (file.end - file.at >= 8) {
    const kind = textOf(file.take(4)), length = file.number(4);
    // Some files give a wrong length for their last track.
    const track = new Reader(bytes, file.at, Math.min(file.end, file.at + length));
    file.at = track.end;
    if (kind === "MTrk") readTrack(track, result, index++);
  }
  if (!result.tracks.length) throw new Error("this MIDI file has no notes");
  return result;
}

function readTrack(track, result, index) {
  const channels = new Map();
  let time = 0, status = 0, name = "";
  const channelOf = number => {
    if (!channels.has(number)) channels.set(number, {program: null, drums: number === DRUMS, notes: [], open: new Map()});
    return channels.get(number);
  };
  const stop = (channel, pitch) => {
    const started = channel.open.get(pitch);
    if (started?.length) started.shift().end = time;
  };
  while (!track.done) {
    time += track.variable();
    let first = track.byte();
    if (first === 0xFF) {
      const type = track.byte(), data = track.take(track.variable());
      if (type === 0x2F) break;
      if (type === 3) name ||= textOf(data);
      else if (type === 0x51 && data.length === 3) result.tempos.push({time, bpm: 60_000_000 / Math.max(1, data[0] << 16 | data[1] << 8 | data[2])});
      else if (type === 0x58 && data.length >= 2 && data[0] && data[1] <= 6) result.times.push({time, beats: [data[0], 2 ** data[1]]});
      else if (type === 0x59 && data.length >= 2 && Math.abs(data[0] << 24 >> 24) <= 7) result.keys.push({time, key: data[0] << 24 >> 24, minor: data[1] === 1});
      continue;
    }
    if (first === 0xF0 || first === 0xF7) { track.take(track.variable()); continue; }
    // A missing status byte repeats the one before.
    if (first & 128) { status = first; first = track.byte(); }
    if (status < 128) throw new Error("the MIDI file is damaged");
    const kind = status >> 4, channel = channelOf(status & 15);
    if (kind === PROGRAM) { if (!channel.notes.length) channel.program = first; continue; }
    if (kind === PRESSURE) continue;
    const second = track.byte();
    if (kind === NOTE_ON && second) {
      const note = {start: time, end: null, pitch: first, velocity: second};
      channel.notes.push(note);
      if (!channel.open.has(first)) channel.open.set(first, []);
      channel.open.get(first).push(note);
    } else if (kind === NOTE_ON || kind === NOTE_OFF) stop(channel, first);
    else if (kind === CONTROL && first === PEDAL && second >= 64) result.pedal = true;
  }
  const sounding = [...channels].filter(([, channel]) => channel.notes.length);
  // The name of a track without notes, or of the only one, is that of the piece.
  if (index === 0 && name && sounding.length !== 1) { result.title = name.split(";")[0].trim(); name = ""; }
  for (const [, {program, drums, notes}] of sounding.sort(([a], [b]) => a - b)) {
    for (const note of notes) note.end ??= time;
    result.tracks.push({name: sounding.length === 1 ? name : "", program, drums, notes});
  }
}
