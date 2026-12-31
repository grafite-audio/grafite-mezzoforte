// The window for a new score: templates, a file, or an example.
import {createScore, hasMusic, TEMPLATES} from "./templates.js";
import {MAJORS, MINORS, pair, TIMES} from "./palettes.js";
import {pageToTree, treeToElement} from "../render/svg.js";
import {layoutDocument} from "../layout/layout.js";

export function createStart(window, {create, open, sample}) {
  const $ = name => window.querySelector(`#start-${name}`);
  let chosen = "single";
  // Small drawings of the real pages, with larger staves so that they can be read.
  const cards = new Map(Object.entries(TEMPLATES).map(([id, {label}]) => {
    const button = Object.assign(document.createElement("button"), {type: "button"});
    const score = createScore({template: id, measures: 6});
    const [page] = layoutDocument({...score, style: {...score.style, staffHeight: 14, staffDistance: 16, systemDistance: 24, partNames: "none"}}).pages;
    button.dataset.template = id;
    button.append(treeToElement(pageToTree(page), document), label);
    button.addEventListener("click", () => { chosen = id; refresh(); });
    button.addEventListener("dblclick", () => $("create").click());
    return [id, button];
  }));
  $("templates").replaceChildren(...cards.values());
  $("time").replaceChildren(...TIMES.map(name => new Option(name, name)));
  $("key").replaceChildren(...MAJORS.map((major, i) => new Option(`${major} major, ${MINORS[i]} minor`, i - 7)));
  function refresh() {
    for (const [id, button] of cards) button.setAttribute("aria-pressed", String(id === chosen));
    for (const name of ["time", "key", "measures"]) $(name).disabled = !hasMusic(chosen);
  }
  const reset = () => {
    chosen = "single";
    $("title-text").value = $("composer").value = "";
    $("time").value = "4/4";
    $("key").value = "0";
    $("measures").value = "8";
    refresh();
  };
  $("cancel").addEventListener("click", () => window.close("cancel"));
  $("open").addEventListener("click", () => { window.close("open"); open(); });
  $("sample").addEventListener("change", event => {
    const {value} = event.target;
    event.target.value = "";
    window.close("sample");
    sample(value);
  });
  window.addEventListener("close", () => {
    if (window.returnValue !== "create") return;
    create(createScore({template: chosen, title: $("title-text").value, composer: $("composer").value, time: pair($("time").value),
      key: Number($("key").value), measures: Math.min(500, Math.max(1, Math.round($("measures").valueAsNumber) || 8)), size: $("size").value}));
  });
  return () => { reset(); window.returnValue = ""; window.showModal(); };
}
