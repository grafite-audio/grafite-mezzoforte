// The window that asks how to read a MIDI file.
import {GRIDS, writeMidi} from "../exchange/midi-read.js";
import {insertItem, newText} from "./commands.js";
import {applyOperations} from "../model/operations.js";
import {MAJORS, MINORS} from "./palettes.js";
import {element} from "./widgets.js";

const STAVES = {one: "One staff", two: "Two staves, by hand", lower: "Left hand of the one above"};

// create({document, name, notice}) opens the score. Returns show({midi, name}).
export function createMidiWindow(window, create) {
  const $ = name => window.querySelector(`#midi-${name}`);
  let midi = null, name = "", rows = [], result = null;
  $("key").replaceChildren(...MAJORS.map((major, i) => new Option(`${major} major, ${MINORS[i]} minor`, i - 7)));
  $("grid").replaceChildren(...Object.entries(GRIDS).toReversed().map(([value, label]) => new Option(label, value)));

  function read() {
    const key = Number($("key").value), {key: known, hasKey} = midi;
    // The key of the file may change along the piece; a chosen one does not.
    const same = key === known.key;
    return writeMidi(midi, {key: hasKey && same ? null : {key, minor: same && known.minor}, grid: Number($("grid").value), triplets: $("triplets").checked,
      tracks: rows.map(row => ({use: row.use.checked, name: row.name.value, staves: row.staves.value}))});
  }
  function refresh() {
    rows.forEach((row, i) => {
      row.node.classList.toggle("off", !row.use.checked);
      // A left hand needs a right one.
      const lower = [...row.staves.options].find(option => option.value === "lower"), above = rows[i - 1];
      lower.disabled = !above?.use.checked || above.staves.value !== "one" || midi.tracks[i].drums || midi.tracks[i - 1].drums;
      if (lower.selected && lower.disabled) row.staves.value = "one";
    });
    let text = "";
    result = null;
    try {
      result = read();
      const {far, count} = result, share = Math.round((1 - far / Math.max(1, count)) * 100);
      text = far / count > 0.1 ? `Only ${share}% of the notes are close to this grid. The file was probably played freely: the rhythm will need corrections. Quantise it first for a better result.`
        : far ? `${share === 100 ? "Nearly all" : `${share}% of`} the notes are close to this grid. The others go to the nearest point.` : "All the notes are on this grid.";
    } catch (error) { text = `Not possible: ${error.message}.`; }
    $("fit").textContent = text;
    $("open").disabled = !result;
  }
  function row(track, i) {
    const use = element("input", {type: "checkbox", checked: true}), title = element("input", {type: "text", value: track.name, maxLength: 60});
    const staves = element("select", {}, ...Object.entries(STAVES).map(([id, label]) => new Option(label, id)));
    // Drums have one staff, and the first track has no right hand before it.
    for (const option of staves.options) option.hidden = option.disabled = (track.drums && option.value !== "one") || (!i && option.value === "lower");
    staves.value = track.staves;
    for (const [input, label] of [[use, "Use"], [title, "Name"], [staves, "Staves"]]) input.setAttribute("aria-label", `${label}, track ${i + 1}`);
    const node = element("tr", {}, ...[use, title, String(track.notes), staves].map(content => element("td", {}, content)));
    return {node, use, name: title, staves};
  }
  window.addEventListener("change", refresh);
  $("cancel").addEventListener("click", () => window.close("cancel"));
  window.addEventListener("close", () => {
    if (window.returnValue !== "open" || !result) return;
    // The names may have changed since the last look.
    const {document, missing} = read(), title = $("title").value.trim();
    create({document: title ? applyOperations(document, insertItem({...newText(document, "title"), text: title})) : document, name, notice: `Read without ${missing.join("; ")}.`});
  });
  return file => {
    ({midi, name} = file);
    rows = midi.tracks.map(row);
    $("tracks").replaceChildren(...rows.map(item => item.node));
    $("title").value = midi.title || name;
    $("key").value = String(midi.key.key);
    $("grid").value = String(midi.grid);
    $("triplets").checked = true;
    refresh();
    window.returnValue = "";
    window.showModal();
  };
}
