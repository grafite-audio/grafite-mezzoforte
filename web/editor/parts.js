// Parts taken out of a score. Each is a document of its own: later changes to
// the score do not reach it. No browser access.
import {nextId} from "../model/document.js";
import {namesIn} from "../model/music.js";

export const partLabel = (document, id) => {
  const at = document.parts.findIndex(part => part.id === id);
  return document.parts[at].name.trim() || `Part ${at + 1}`;
};

export function extractPart(document, id) {
  const part = document.parts.find(item => item.id === id);
  const staves = new Set(part.staves.map(staff => staff.id)), [first] = part.staves;
  const {groups: _, marks, clefs, ...rest} = document;
  const voices = document.voices.filter(voice => staves.has(voice.staff));
  const present = new Set(voices.flatMap(voice => voice.events.flatMap(namesIn)));
  // Tempo marks belong to everybody, and stand over the first staff.
  const ownMarks = (marks ?? []).filter(mark => mark.type === "tempo" || staves.has(mark.staff))
    .map(mark => staves.has(mark.staff) ? mark : {...mark, staff: first.id});
  const ownClefs = (clefs ?? []).filter(change => staves.has(change.staff));
  // The titles stay. Free texts were placed for the pages of the score.
  const freeItems = document.freeItems.filter(item => item.role !== "free" && (item.page === 1 || item.page === "all"));
  if (part.name.trim()) freeItems.push({id: nextId(document, "t"), type: "text", role: "free", text: part.name.trim(), layer: "text", page: 1,
    anchor: {h: "margin-left", v: "margin-top", dx: 0, dy: 0}, font: {size: 13}});
  return {...rest, style: {...document.style, partNames: "none", multiRests: true}, parts: [part], voices, freeItems,
    spans: document.spans.filter(span => present.has(span.from) && present.has(span.to)),
    // Breaks that suit the score do not suit a part.
    measures: document.measures.map(({break: _, ...measure}) => measure),
    ...(ownMarks.length && {marks: ownMarks}), ...(ownClefs.length && {clefs: ownClefs})};
}
