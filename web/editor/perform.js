// Full screen for playing: one or two whole pages, turned by a click, the
// keyboard or a pedal, which sends the same keys as the arrows.
import {pageToTree, treeToElement} from "../render/svg.js";

const NEXT = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"], BACK = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
const IDLE = 2500, WHEEL_PAUSE = 350;      // milliseconds

// Returns open(pages, index). onClose(index) gets the page that was in view.
export function createPerform(container, onClose) {
  const [sheets, bar] = container.children, [close, count] = bar.children;
  const others = [...document.body.children].filter(node => node !== container && node.tagName !== "DIALOG");
  let pages = [], first = 0, drawn = new Map(), lock = null, idle = 0, turned = 0;

  // Two pages where both fit at full height.
  const together = () => {
    const {width, height} = pages[first];
    return pages.length > 1 && container.clientWidth / container.clientHeight >= 2 * width / height * 0.98 ? 2 : 1;
  };
  function sheet(index) {
    if (!drawn.has(index)) drawn.set(index, treeToElement(pageToTree(pages[index], {purpose: "export"}), document));
    return drawn.get(index);
  }
  function show() {
    const number = together(), shown = pages.slice(first, first + number);
    const scale = Math.min(container.clientHeight / Math.max(...shown.map(page => page.height)), container.clientWidth / shown.reduce((total, page) => total + page.width, 0));
    sheets.replaceChildren(...shown.map((page, i) => {
      const node = sheet(first + i);
      node.setAttribute("width", page.width * scale);
      node.setAttribute("height", page.height * scale);
      return node;
    }));
    const last = first + shown.length;
    count.textContent = `${shown.length > 1 ? `${first + 1}–${last}` : first + 1} / ${pages.length}`;
    // The next pages are ready before they are needed.
    setTimeout(() => { for (let i = last; i < Math.min(pages.length, last + number) && !container.hidden; i++) sheet(i); });
  }
  function turn(step) {
    const next = first + step * together();
    if (next >= pages.length || (step < 0 && first === 0)) return;
    first = Math.max(0, next);
    show();
  }
  function wake() {
    container.classList.remove("idle");
    clearTimeout(idle);
    idle = setTimeout(() => container.classList.add("idle"), IDLE);
  }
  // Keeps the screen on, where the browser can.
  async function keepOn() {
    try { lock = await navigator.wakeLock?.request("screen"); } catch { lock = null; }
    if (container.hidden) release();
  }
  const release = () => { lock?.release().catch(() => {}); lock = null; };

  function leave() {
    if (container.hidden) return;
    container.hidden = true;
    for (const node of others) node.inert = false;
    clearTimeout(idle);
    release();
    drawn = new Map();
    sheets.replaceChildren();
    // Nothing outside can take the focus before full screen has ended.
    const ended = document.fullscreenElement ? document.exitFullscreen().catch(() => {}) : Promise.resolve();
    ended.then(() => onClose(first));
  }

  close.addEventListener("click", leave);
  sheets.addEventListener("click", event => turn(event.clientX < container.clientWidth / 3 ? -1 : 1));
  container.addEventListener("pointermove", wake);
  container.addEventListener("wheel", event => {
    const amount = event.deltaY || event.deltaX;
    if (!amount || event.timeStamp - turned < WHEEL_PAUSE) return;
    turned = event.timeStamp;
    turn(Math.sign(amount));
  }, {passive: true});
  addEventListener("keydown", event => {
    if (container.hidden) return;
    event.stopImmediatePropagation();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") leave();
    else if (NEXT.includes(event.key)) turn(1);
    else if (BACK.includes(event.key)) turn(-1);
    else if (event.key === "Home") { first = 0; show(); }
    else if (event.key === "End") { first = pages.length - 1 - (pages.length - 1) % together(); show(); }
    else return;
    event.preventDefault();
  }, true);
  // Esc in full screen belongs to the browser, which only says that it left.
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) leave(); });
  document.addEventListener("visibilitychange", () => { if (!container.hidden && document.visibilityState === "visible") keepOn(); });
  new ResizeObserver(() => { if (!container.hidden) show(); }).observe(container);

  return (scenePages, index) => {
    pages = scenePages;
    first = index;
    drawn = new Map();
    container.hidden = false;
    for (const node of others) node.inert = true;
    if (together() === 2) first -= first % 2;
    show();
    wake();
    keepOn();
    // Without full screen, the pages still fill the window.
    container.requestFullscreen?.().then(() => { if (container.hidden) document.exitFullscreen().catch(() => {}); }, () => {});
  };
}
