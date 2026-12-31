// Fields, buttons and icons of the panels. They are built once and then
// refreshed in place, so keyboard focus survives every change.
import {planEvent} from "../layout/music/cells.js";
import {boxOf, boxOfAll, drawEvents} from "../layout/music/shapes.js";
import {draw, treeToElement} from "../render/svg.js";

export function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

// kind: number, text, line, check or select. get() returns undefined for a mix of values.
export function field({label, kind, options, get, set, enabled = () => true, wide = false, ...limits}) {
  const input = kind === "select" ? element("select") : kind === "text" ? element("textarea", {rows: 3})
    : element("input", {type: {check: "checkbox", line: "text"}[kind] ?? "number", ...limits});
  let shown;
  const refresh = () => {
    const value = get();
    input.disabled = !enabled();
    if (kind === "check") {
      input.checked = value === true;
      input.indeterminate = value === undefined;
      return;
    }
    if (kind === "select") {
      const choices = options();
      const key = JSON.stringify([choices, value === undefined]);
      if (key !== shown) {
        shown = key;
        const mixed = value === undefined ? [element("option", {value: "", textContent: "Mixed", disabled: true})] : [];
        input.replaceChildren(...mixed, ...choices.map(([id, text]) => element("option", {value: id, textContent: text})));
      }
      input.value = value ?? "";
      return;
    }
    const text = value === undefined ? "" : String(value);
    if (input.value !== text) input.value = text;
    if (kind === "number") input.placeholder = value === undefined ? "Mixed" : "";
  };
  input.addEventListener("change", () => {
    if (kind === "check") set(input.checked);
    else if (kind !== "number") set(input.value);
    else if (input.value !== "" && Number.isFinite(input.valueAsNumber)) set(input.valueAsNumber);
    refresh();   // an unusable value goes back to the last good one
  });
  const className = `field${kind === "check" ? " check" : ""}${wide ? " wide" : ""}`;
  return {node: element("label", {className}, element("span", {textContent: label}), input), refresh};
}

export const section = (title, ...fields) => ({
  node: element("section", {}, element("h2", {textContent: title}),
    element("div", {className: "fields"}, ...fields.map(item => item.node))),
  refresh() { for (const item of fields) item.refresh(); },
});

export const icon = (items, [x, y, w, h], size, width = size) => treeToElement({tag: "svg", children: items.map(item => draw(item, false)),
  attributes: {class: "icon", "aria-hidden": "true",
    viewBox: `${x + w / 2 - width / 2} ${y + h / 2 - size / 2} ${width} ${size}`}}, document);

export function noteIcon(base, rest = false) {
  const notes = rest ? [] : [{position: 1}];
  const flags = rest ? 0 : Math.max(0, Math.log2(base[1] / base[0]) - 2);
  const event = {id: "", base, dots: 0, notes, flags, stem: base[1] > 1 && !rest ? "up" : null, beam: null};
  const [drawing] = drawEvents([{event, plan: planEvent(event), x: 0}]);
  const [x, y, w, h] = drawing.box;
  const size = Math.max(4.6, h);
  return icon([drawing], [x, y, w, h], size, 2.8);
}

// Buttons that show a state. Each entry is {content, label, run, pressed, enabled}.
export function buttons(className, entries) {
  const nodes = entries.map(({content, label, run}) => {
    const node = element("button", {type: "button", title: label}, content);
    node.setAttribute("aria-label", label);
    node.addEventListener("click", run);
    return node;
  });
  return {node: element("div", {className: `buttons wide ${className}`}, ...nodes), refresh() {
    entries.forEach(({pressed, enabled}, i) => {
      if (pressed) nodes[i].setAttribute("aria-pressed", String(pressed()));
      if (enabled) nodes[i].disabled = !enabled();
    });
  }};
}

// The icon of one or more music symbols.
export const symbol = (items, size, width) => icon(items, items.length > 1 ? boxOfAll(items) : boxOf(items[0]), size, width);

// Words that explain what to do. `text` is a function.
export function hint(text) {
  const node = element("p", {className: "hint wide"});
  return {node, refresh() { node.textContent = text(); node.hidden = !node.textContent; }};
}

// Buttons of which one is chosen: tabs, or the groups of the palette.
// entries: [[id, content, label]]. choose(id) runs on a click.
export function chooser(container, entries, choose) {
  const nodes = new Map(entries.map(([id, content, label]) => {
    const node = element("button", {type: "button", title: label}, content);
    node.setAttribute("aria-label", label);
    node.setAttribute("role", "tab");
    node.dataset.choice = id;
    node.addEventListener("click", () => choose(id));
    return [id, node];
  }));
  container.setAttribute("role", "tablist");
  container.replaceChildren(...nodes.values());
  container.addEventListener("keydown", event => {
    const step = {ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1}[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const ids = [...nodes.keys()], at = ids.findIndex(id => nodes.get(id) === document.activeElement);
    const next = ids[(at + step + ids.length) % ids.length];
    choose(next);
    nodes.get(next).focus();
  });
  return id => nodes.forEach((node, name) => {
    node.setAttribute("aria-selected", String(name === id));
    node.tabIndex = name === id || !nodes.has(id) ? 0 : -1;
  });
}
