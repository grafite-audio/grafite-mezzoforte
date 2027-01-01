// Menus of the top bar and of the right button, and the help window, which stays open while writing.
const choicesOf = items => [...items.querySelectorAll("button:enabled")].filter(item => !item.hidden);
function stepFocus(items, step) {
  const list = choicesOf(items), at = list.indexOf(document.activeElement);
  list[at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length]?.focus();
}

export function createMenus() {
  let open = null;
  const close = (focus = false) => {
    if (!open) return;
    open.items.hidden = true;
    open.button.setAttribute("aria-expanded", "false");
    if (focus) open.button.focus();
    open = null;
  };
  for (const menu of document.querySelectorAll(".menu")) {
    const [button, items] = menu.children;
    const show = () => {
      close();
      items.hidden = false;
      button.setAttribute("aria-expanded", "true");
      open = {button, items};
    };
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", event => {
      if (open?.button === button) { close(); return; }
      show();
      if (event.detail === 0) choicesOf(items)[0]?.focus();       // opened from the keyboard
    });
    items.addEventListener("click", event => { if (event.target.closest("button")) close(true); });
    menu.addEventListener("keydown", event => {
      const step = {ArrowDown: 1, ArrowUp: -1}[event.key];
      if (event.key === "Escape" && open) close(true);
      else if (step) {
        if (!open) show();
        stepFocus(items, step);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
  }
  addEventListener("pointerdown", event => { if (open && !event.target.closest(".menu")) close(); }, true);
}

// Returns a function that shows entries, as `context-menu.js` makes them, at a
// place in the window. `leave` gives the keys back to the music.
export function createContextMenu(names, leave) {
  const items = document.createElement("div");
  items.className = "items context";
  items.hidden = true;
  items.tabIndex = -1;
  items.setAttribute("role", "menu");
  document.body.append(items);
  const close = () => { if (!items.hidden) { items.hidden = true; leave(); } };
  items.addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey) { close(); return; }        // the shortcuts go on working
    event.stopPropagation();
    const step = {ArrowDown: 1, ArrowUp: -1}[event.key];
    if (step) stepFocus(items, step);
    else if (["Escape", "Tab"].includes(event.key)) close();
    else return;
    event.preventDefault();
  });
  items.addEventListener("contextmenu", event => event.preventDefault());
  for (const type of ["pointerdown", "wheel"]) addEventListener(type, event => { if (!items.contains(event.target)) close(); }, {capture: true, passive: true});
  for (const type of ["blur", "resize"]) addEventListener(type, event => { if (event.target === window) close(); });
  return (entries, x, y) => {
    items.replaceChildren(...entries.map(entry => {
      if (!entry) return document.createElement("hr");
      const {label, keys, run, enabled = true} = entry;
      const button = Object.assign(document.createElement("button"), {type: "button", textContent: label, disabled: !enabled});
      button.setAttribute("role", "menuitem");
      if (keys) button.append(Object.assign(document.createElement("kbd"), {textContent: names(keys)}));
      // Closed first: the command may open a field and keep the keys there.
      button.addEventListener("click", () => { close(); run(); });
      return button;
    }));
    items.hidden = false;
    const {width, height} = items.getBoundingClientRect();
    items.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
    items.style.top = `${Math.max(4, Math.min(y, innerHeight - height - 4))}px`;
    items.focus({preventScroll: true});
  };
}

export function createHelp(window) {
  const topics = [...window.querySelectorAll("section")], [tabs, search] = ["nav", "input"].map(tag => window.querySelector(tag));
  const buttons = topics.map(topic => {
    const button = Object.assign(document.createElement("button"), {type: "button", textContent: topic.dataset.title});
    button.addEventListener("click", () => { search.value = ""; show(topic); });
    return button;
  });
  tabs.replaceChildren(...buttons);
  // One topic or, while searching, every line with all the words.
  function show(topic) {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let found = 0;
    topics.forEach((item, i) => {
      let inside = 0;
      for (const row of item.querySelectorAll("dl > div")) {
        const text = row.textContent.toLowerCase();
        row.hidden = !words.every(word => text.includes(word));
        if (!row.hidden) inside++;
      }
      item.hidden = words.length ? !inside : item !== topic;
      item.querySelector("h3").hidden = !words.length;
      buttons[i].setAttribute("aria-pressed", String(!words.length && item === topic));
      found += inside;
    });
    window.querySelector("#help-none").hidden = found > 0;
  }
  search.addEventListener("input", () => show(topics[0]));
  show(topics[0]);
  const title = window.querySelector("header"), close = () => { window.close(); document.getElementById("pages").focus({preventScroll: true}); };
  window.querySelector("#help-close").addEventListener("click", close);
  window.addEventListener("keydown", event => { if (event.key === "Escape") { close(); event.stopPropagation(); } });
  // The title bar moves the window, which never leaves the screen.
  title.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.target.closest("button")) return;
    const box = window.getBoundingClientRect(), dx = event.clientX - box.left, dy = event.clientY - box.top;
    const move = ({clientX, clientY}) => {
      window.style.left = `${Math.max(0, Math.min(innerWidth - box.width, clientX - dx))}px`;
      window.style.top = `${Math.max(0, Math.min(innerHeight - 60, clientY - dy))}px`;
      window.style.right = "auto";
    };
    title.setPointerCapture(event.pointerId);
    title.addEventListener("pointermove", move);
    title.addEventListener("lostpointercapture", () => title.removeEventListener("pointermove", move), {once: true});
  });
  return () => { if (window.open) close(); else window.show(); };
}
