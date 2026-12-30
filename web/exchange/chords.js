// Chord symbols between text, such as "F#m7/A", and the kinds of MusicXML.
const KINDS = [["", "major"], ["m", "minor"], ["7", "dominant"], ["maj7", "major-seventh"], ["m7", "minor-seventh"], ["dim", "diminished"],
  ["dim7", "diminished-seventh"], ["m7b5", "half-diminished"], ["aug", "augmented"], ["aug7", "augmented-seventh"], ["mmaj7", "major-minor"],
  ["6", "major-sixth"], ["m6", "minor-sixth"], ["9", "dominant-ninth"], ["maj9", "major-ninth"], ["m9", "minor-ninth"],
  ["11", "dominant-11th"], ["maj11", "major-11th"], ["m11", "minor-11th"], ["13", "dominant-13th"], ["maj13", "major-13th"], ["m13", "minor-13th"],
  ["sus2", "suspended-second"], ["sus4", "suspended-fourth"], ["5", "power"]];
const OTHER_NAMES = {M: "", maj: "", min: "m", "-": "m", M7: "maj7", "Δ": "maj7", "Δ7": "maj7", min7: "m7", "-7": "m7", "°": "dim", o: "dim",
  "°7": "dim7", o7: "dim7", "ø": "m7b5", "ø7": "m7b5", "+": "aug", "+7": "aug7", mM7: "mmaj7", sus: "sus4", M9: "maj9", min9: "m9", min6: "m6"};
const SIGNS = {b: -1, "♭": -1, "#": 1, "♯": 1, bb: -2, "##": 2};
const signOf = alter => ({"-2": "bb", "-1": "b", 0: "", 1: "#", 2: "##"})[alter] ?? "";
const NOTE = "([A-G])(bb|b|♭|##|#|♯)?";

// {root, alter, kind, suffix, bass, bassAlter}, or null for a text without a root.
export function readChord(text) {
  const match = text.trim().match(new RegExp(`^${NOTE}([^/]*(?:/\\d+[^/]*)*)(?:/${NOTE})?$`));
  if (!match) return null;
  const [, root, sign, suffix, bass = null, bassSign] = match;
  const plain = suffix.replace(/[()\s]/g, "");
  const kind = KINDS.find(([name]) => name === (OTHER_NAMES[plain] ?? plain))?.[1] ?? "other";
  return {root, alter: SIGNS[sign] ?? 0, kind, suffix, bass, bassAlter: SIGNS[bassSign] ?? 0};
}

// `degrees` are [{value, alter, type}] and count only where no text is given.
export function writeChord({root, alter = 0, kind, text = null, bass = null, bassAlter = 0, degrees = []}) {
  const suffix = text ?? (KINDS.find(([, name]) => name === kind)?.[0] ?? "") + degrees.map(degree =>
    (degree.type === "subtract" ? "no" : degree.type === "add" && !degree.alter ? "add" : "") + signOf(degree.alter) + degree.value).join("");
  return root + signOf(alter) + suffix + (bass ? `/${bass}${signOf(bassAlter)}` : "");
}
