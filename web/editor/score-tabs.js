// The row with the open scores, hidden while there is only one.
import {element} from "./widgets.js";

// list: [{key, name, modified, current}]. Commands: choose(key), close(key),
// add(), menu(key, x, y).
export function createScoreTabs(container, {choose, close, add, menu}) {
  const list = element("div", {className: "list"});
  const more = element("button", {type: "button", title: "New or open…", textContent: "+"});
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", "Open scores");
  more.setAttribute("aria-label", "New or open score");
  more.addEventListener("click", add);
  container.append(list, more);

  const nodes = new Map();
  const make = key => {
    const tab = element("button", {type: "button"}), cross = element("button", {type: "button", className: "close", textContent: "×", tabIndex: -1});
    const node = element("div", {className: "score"}, tab, cross);
    tab.setAttribute("role", "tab");
    tab.addEventListener("click", () => choose(key));
    cross.addEventListener("click", () => close(key));
    node.addEventListener("auxclick", event => { if (event.button === 1) close(key); });
    node.addEventListener("contextmenu", event => {
      event.preventDefault();
      const box = node.getBoundingClientRect(), byKey = event.button === 0 && !event.ctrlKey;
      menu(key, byKey ? box.left : event.clientX, byKey ? box.bottom : event.clientY);
    });
    return node;
  };
  list.addEventListener("keydown", event => {
    const keys = [...nodes.keys()], at = keys.findIndex(key => nodes.get(key).contains(document.activeElement));
    const next = {ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: keys.length - 1}[event.key];
    if (at < 0 || (next === undefined && event.key !== "Delete")) return;
    event.preventDefault();
    event.stopPropagation();
    if (next === undefined) { close(keys[at]); return; }
    const key = keys[(next + keys.length) % keys.length];
    choose(key);
    nodes.get(key).firstElementChild.focus();
  });

  let shown = null;
  return scores => {
    container.hidden = scores.length < 2;
    const state = JSON.stringify(scores);
    if (state === shown) return;
    shown = state;
    for (const key of nodes.keys()) if (!scores.some(score => score.key === key)) { nodes.get(key).remove(); nodes.delete(key); }
    scores.forEach(({key, name, modified, current}, i) => {
      if (!nodes.has(key)) nodes.set(key, make(key));
      const node = nodes.get(key), [tab, cross] = node.children;
      if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null);
      tab.textContent = tab.title = name;
      if (modified) tab.title += " · not saved";
      tab.setAttribute("aria-label", tab.title);
      tab.setAttribute("aria-selected", String(current));
      tab.tabIndex = current ? 0 : -1;
      cross.title = `Close ${name}`;
      cross.setAttribute("aria-label", cross.title);
      node.classList.toggle("modified", modified);
      if (current) node.scrollIntoView({block: "nearest", inline: "nearest"});
    });
  };
}
