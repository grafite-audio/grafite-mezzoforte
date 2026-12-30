// Compressed MusicXML (.mxl): a zip archive whose container names the score.
import {decodeText, parseXml} from "./xml.js";

const LARGEST = 200e6;

// The bytes of the score in an archive, or null when it is not an archive.
export async function readMxl(bytes) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4B) return null;
  const files = listFiles(bytes);
  const container = files.get("META-INF/container.xml");
  const named = container && parseXml(decodeText(await unpack(bytes, container))).find("rootfiles")?.all("rootfile")
    .find(file => !file.attributes["media-type"] || file.attributes["media-type"].includes("musicxml+xml"))?.attributes["full-path"];
  const score = files.get(named) ?? [...files].find(([name]) => /\.(musicxml|xml)$/i.test(name) && !name.startsWith("META-INF"))?.[1];
  if (!score) throw new Error("is an archive without a score");
  return unpack(bytes, score);
}

function listFiles(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The list of files is at the end, before a comment of any length.
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054B50) end--;
  if (end < 0) throw new Error("is a damaged archive");
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014B50) throw new Error("is a damaged archive");
    const [nameLength, extra, comment] = [28, 30, 32].map(offset => view.getUint16(at + offset, true));
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      {method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true)});
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

async function unpack(bytes, {method, packed, size, offset}) {
  if (size > LARGEST) throw new Error("is too large");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (offset + 30 > bytes.length) throw new Error("is a damaged archive");
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  const data = bytes.subarray(start, start + packed);
  if (method === 0) return data;
  if (method !== 8) throw new Error("uses a compression that cannot be read");
  // Read piece by piece, so that a false size cannot fill the memory.
  const pieces = [];
  let total = 0;
  try {
    for await (const piece of new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))) {
      total += piece.length;
      if (total > LARGEST) break;
      pieces.push(piece);
    }
  } catch { throw new Error("is a damaged archive"); }
  if (total > LARGEST) throw new Error("is too large");
  return new Uint8Array(await new Blob(pieces).arrayBuffer());
}
