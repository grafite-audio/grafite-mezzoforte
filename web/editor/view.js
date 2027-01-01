// The scrolling area with the pages. Each page holds the drawing and, above
// it, an overlay for selection marks and guides, which is never exported.
import {draw, pageToTree, treeToElement} from "../render/svg.js";

export const SCREEN_PIXELS_PER_MM = 96 / 25.4;   // CSS defines 96 pixels per inch
const MIN_ZOOM = 0.25, MAX_ZOOM = 8;
const SCROLL_BAR = 16;
const node = (tag, attributes) => ({tag, attributes, children: []});

export class PageView {
  #drawn = [];
  scene = null;
  zoom = 1;          // a number, "fit" for the width of the window or "page" for whole pages
  arrangement = "column";      // or "row", or "pairs"

  constructor(container) {
    this.container = container;
    new ResizeObserver(() => { if (typeof this.zoom === "string") this.#resize(); }).observe(container);
  }

  get pages() { return [...this.container.children]; }

  show(scene) {
    this.scene = scene;
    while (this.container.children.length > scene.pages.length) this.container.lastElementChild.remove();
    this.#drawn.length = scene.pages.length;
    scene.pages.forEach((page, i) => {
      let element = this.container.children[i];
      if (!element) {
        element = document.createElement("div");
        element.className = "page";
        element.append(document.createElement("i"),
          treeToElement(node("svg", {class: "overlay", "aria-hidden": "true"}), document));
        this.container.append(element);
        this.#drawn[i] = null;
      }
      // Pages that did not change keep their elements.
      const content = JSON.stringify(page);
      if (this.#drawn[i] === content) return;
      this.#drawn[i] = content;
      const paper = treeToElement(pageToTree(page), document);
      paper.setAttribute("role", "img");
      paper.setAttribute("aria-label", `Page ${page.number}`);
      element.firstElementChild.replaceWith(paper);
      element.lastElementChild.setAttribute("viewBox", `0 0 ${page.width} ${page.height}`);
    });
    this.#resize();
  }

  get scale() {
    if (typeof this.zoom === "number") return this.zoom * SCREEN_PIXELS_PER_MM;
    const style = getComputedStyle(this.container), gap = parseFloat(style.columnGap);
    const [{width, height}, second] = this.scene.pages, across = this.arrangement === "pairs" && second ? 2 : 1;
    // The free room without scroll bars, which depend on the answer.
    const wide = this.container.offsetWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - (across - 1) * gap - SCROLL_BAR;
    const high = this.container.offsetHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - SCROLL_BAR;
    return Math.max(this.zoom === "page" ? Math.min(wide / (width * across), high / height) : wide / (width * across), MIN_ZOOM * SCREEN_PIXELS_PER_MM);
  }

  // Keeps the page in view where it can.
  arrange(arrangement) {
    const area = this.container.getBoundingClientRect();
    const index = this.scene ? this.nearestPage(area.left + area.width / 2, area.top + area.height / 2) : 0;
    this.arrangement = arrangement;
    this.container.dataset.arrangement = arrangement;
    this.#resize();
    if (this.scene) this.goTo(index);
  }
  goTo(index) { this.pages[index]?.scrollIntoView({block: "start", inline: "center"}); }

  #resize() {
    if (!this.scene) return;
    const {scale} = this;
    this.scene.pages.forEach((page, i) => {
      const {style} = this.container.children[i];
      style.width = `${page.width * scale}px`;
      style.height = `${page.height * scale}px`;
    });
  }

  // Changes the zoom and keeps the point under (clientX, clientY) in place.
  setZoom(zoom, clientX = null, clientY = null) {
    const area = this.container.getBoundingClientRect();
    clientX ??= area.left + area.width / 2;
    clientY ??= area.top + area.height / 2;
    const index = this.nearestPage(clientX, clientY);
    const point = this.toPage(index, clientX, clientY);
    this.zoom = typeof zoom === "string" ? zoom : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.#resize();
    const rect = this.pages[index].getBoundingClientRect();
    this.container.scrollBy(rect.left + point.x * this.scale - clientX, rect.top + point.y * this.scale - clientY);
  }

  nearestPage(clientX, clientY) {
    const distance = rect => Math.hypot(Math.max(rect.left - clientX, clientX - rect.right, 0), Math.max(rect.top - clientY, clientY - rect.bottom, 0));
    const distances = this.pages.map(page => distance(page.getBoundingClientRect()));
    return distances.indexOf(Math.min(...distances));
  }

  // Index of the page under a point, or -1.
  pageAt(clientX, clientY) {
    return this.pages.findIndex(page => {
      const rect = page.getBoundingClientRect();
      return clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom;
    });
  }

  toPage(index, clientX, clientY) {
    const rect = this.pages[index].getBoundingClientRect();
    return {x: (clientX - rect.left) / this.scale, y: (clientY - rect.top) / this.scale};
  }

  // Shows items away from their place without touching the document.
  preview(ids, dx, dy, index) {
    this.pages.forEach((page, i) => page.classList.toggle("dragging", i === index));
    this.#each(ids, element => {
      // Symbols already have a transform of their own.
      element.dataset.transform ??= element.getAttribute("transform") ?? "";
      element.setAttribute("transform", `translate(${dx} ${dy}) ${element.dataset.transform}`);
    });
  }
  endPreview(ids) {
    for (const page of this.pages) page.classList.remove("dragging");
    this.#each(ids, element => {
      if (element.dataset.transform) element.setAttribute("transform", element.dataset.transform);
      else element.removeAttribute("transform");
      delete element.dataset.transform;
    });
  }
  setHidden(id, hidden) {
    this.#each([id], element => hidden ? element.setAttribute("visibility", "hidden") : element.removeAttribute("visibility"));
  }
  #each(ids, action) {
    for (const id of ids) this.container.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach(action);
  }

  // Scrolls just enough to show a box of a page.
  reveal(index, [x, y, w, h], margin = 40) {
    const page = this.pages[index].getBoundingClientRect(), area = this.container.getBoundingClientRect();
    const shift = (start, end, low, high) => start < low ? start - low : end > high ? Math.min(end - high, start - low) : 0;
    const {scale} = this;
    this.container.scrollBy(
      shift(page.left + x * scale - margin, page.left + (x + w) * scale + margin, area.left, area.left + this.container.clientWidth),
      shift(page.top + y * scale - margin, page.top + (y + h) * scale + margin, area.top, area.top + this.container.clientHeight));
  }

  // marks: [{page: index, boxes, area, guides: {x, y}, issues, places, caret, voice, ghost}]
  drawOverlay(marks) {
    this.pages.forEach((element, i) => {
      const {width, height} = this.scene.pages[i];
      const shapes = [];
      for (const {page, boxes = [], area, guides, issues = [], breaks = [], places = [], caret, voice, ghost = []} of marks) {
        if (page !== i) continue;
        const rect = ([x, y, w, h], name) => shapes.push(node("rect", {class: name, x, y, width: w, height: h}));
        for (const box of issues) rect(box, "issue");
        // Forced breaks: an arrow that turns back, or a sheet for a new page.
        for (const {box: [x, y, w, h], break: kind} of breaks) {
          const u = h / 4, right = x + w - u * 0.2, top = y - u * 2.6;
          shapes.push(node("path", {class: "break", d: kind === "page"
            ? `M${right - u * 1.3} ${top}h${u * 0.8}l${u * 0.5} ${u * 0.5}v${u * 1.3}h${-u * 1.3}z`
            : `M${right} ${top}v${u}h${-u * 1.6}m${u * 0.5} ${-u * 0.5}l${-u * 0.5} ${u * 0.5}l${u * 0.5} ${u * 0.5}`}));
        }
        for (const box of places) rect(box, "place");
        if (caret) rect(caret, `caret voice-${voice}`);
        if (ghost.length) shapes.push({tag: "g", attributes: {class: "ghost"}, children: ghost.map(item => draw(item, false))});
        for (const box of boxes) rect(box, "selected");
        if (area) rect(area, "area");
        if (guides?.x != null) shapes.push(node("line", {class: "guide", x1: guides.x, x2: guides.x, y1: 0, y2: height}));
        if (guides?.y != null) shapes.push(node("line", {class: "guide", x1: 0, x2: width, y1: guides.y, y2: guides.y}));
      }
      element.lastElementChild.replaceChildren(...shapes.map(shape => treeToElement(shape, document)));
    });
  }
}
