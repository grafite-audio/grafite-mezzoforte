// New scores. No browser access.
import {createDocument} from "../model/document.js";
import {applyOperations} from "../model/operations.js";
import {ENSEMBLES, insertItem, newText, setEnsemble} from "./commands.js";
import {addMeasures, setKey} from "./measures.js";

// "blank" and "paper" have no measures: the first note adds them.
export const TEMPLATES = {
  blank: {label: "Blank page"},
  single: {label: "Melody"},
  song: {label: "Voice and piano"},
  piano: {label: "Piano"},
  quartet: {label: "String quartet"},
  choir: {label: "Choir"},
  paper: {label: "Music paper"},
};

export const hasMusic = template => Object.hasOwn(ENSEMBLES, template);

export function createScore({template = "single", time = [4, 4], key = 0, measures = 8, size = "A4", title = "", composer = ""} = {}) {
  let score = createDocument({size});
  const change = operations => { score = applyOperations(score, operations); };
  if (hasMusic(template)) {
    change(setEnsemble(score, template));
    change(addMeasures(score, measures));
    const [first] = score.measures;
    change([{op: "set", path: ["measures", "#" + first.id, "time"], value: time}]);
    if (key) change(setKey(first.id, key));
    if (score.parts.length > 1) change([{op: "set", path: ["style", "partNames"], value: "first"}]);
  } else if (template === "blank") change([{op: "set", path: ["page", "blankStaves"], value: false}]);
  for (const [role, text] of Object.entries({title, composer}))
    if (text.trim()) change(insertItem({...newText(score, role), text: text.trim()}));
  return score;
}
