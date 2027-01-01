// Mouse and pen on the pages: select, drag, select an area, place text and
// notes.
import {kindOf, moveItems, selectableIds} from "./commands.js";
import {boxBetween, hitTest, idsInside, itemsOn, keepOnPage, selectedOn, slotAt, snap, union} from "./geometry.js";
import {movePitch} from "./notes.js";
import {moveSigns} from "./signs.js";

const DRAG_START = 4, SNAP = 6, SLACK = 3;   // screen pixels

export function attachPointer(app) {
  const {view} = app;
  const area = view.container;
  let gesture = null;

  const finish = commit => {
    const current = gesture;
    gesture = null;
    if (!current) return;
    if (area.hasPointerCapture(current.pointer)) area.releasePointerCapture(current.pointer);
    current.finish(commit);
    app.drawSelection();
  };

  function startDrag(event, index, ids) {
    const start = view.toPage(index, event.clientX, event.clientY);
    const page = view.scene.pages[index];
    const boxes = itemsOn(page, new Set(ids)).map(item => item.box);
    const box = union(boxes);
    const items = ids.map(id => app.document.freeItems.find(item => item.id === id));
    // Items repeated on several pages cannot move to another one.
    const numbered = items.every(item => item.page === page.number);
    let move = {dx: 0, dy: 0}, target = index;
    return {
      update(moved) {
        const point = view.toPage(index, moved.clientX, moved.clientY);
        const under = numbered ? view.pageAt(moved.clientX, moved.clientY) : index;
        target = under < 0 ? index : under;
        // Work in the target page, then draw relative to the first one.
        const shift = (view.pages[target].getBoundingClientRect().top -
          view.pages[index].getBoundingClientRect().top) / view.scale;
        const wanted = {dx: point.x - start.x, dy: point.y - start.y - shift, guides: {}};
        const snapped = moved.altKey ? wanted
          : snap(box, app.document.page, wanted.dx, wanted.dy, SNAP / view.scale);
        move = keepOnPage(box, app.document.page, snapped.dx, snapped.dy);
        view.preview(ids, move.dx, move.dy + shift, index);
        view.drawOverlay([{page: target, guides: snapped.guides,
          boxes: boxes.map(([x, y, w, h]) => [x + move.dx, y + move.dy, w, h])}]);
      },
      finish(commit) {
        view.endPreview(ids);
        if (commit) app.commit("Move text",
          moveItems(app.document, ids, move.dx, move.dy, target === index ? null : target + 1));
      },
    };
  }

  // Dragging notes changes their pitch, one line or space at a time.
  function startPitch(event, index, ids) {
    const start = view.toPage(index, event.clientX, event.clientY);
    const step = app.document.style.staffHeight / 8;
    let steps = 0;
    return {
      update(moved) {
        steps = Math.round((start.y - view.toPage(index, moved.clientX, moved.clientY).y) / step);
        view.preview(ids, 0, -steps * step, index);
        view.drawOverlay([]);
      },
      finish(commit) {
        view.endPreview(ids);
        if (commit && steps) app.attempt(() => app.commit("Change pitch", movePitch(app.document, ids, steps)));
      },
    };
  }

  // Signs move freely; the file keeps how far they are from their own place.
  function startSigns(event, index, ids) {
    const start = view.toPage(index, event.clientX, event.clientY);
    const boxes = selectedOn(view.scene.pages[index], new Set(ids)).map(item => item.box);
    let move = {dx: 0, dy: 0};
    return {
      update(moved) {
        const point = view.toPage(index, moved.clientX, moved.clientY);
        move = keepOnPage(union(boxes), app.document.page, point.x - start.x, point.y - start.y);
        view.preview(ids, move.dx, move.dy, index);
        view.drawOverlay([{page: index, boxes: boxes.map(([x, y, w, h]) => [x + move.dx, y + move.dy, w, h])}]);
      },
      finish(commit) {
        view.endPreview(ids);
        const space = app.document.style.staffHeight / 4;
        if (commit) app.commit("Move sign", moveSigns(app.document, ids, move.dx / space, move.dy / space));
      },
    };
  }

  function startArea(event, index, previous) {
    const start = view.toPage(index, event.clientX, event.clientY);
    return {
      update(moved) {
        const end = view.toPage(index, moved.clientX, moved.clientY);
        const box = boxBetween(start.x, start.y, end.x, end.y);
        const found = idsInside(view.scene.pages[index], box, selectableIds(app.document));
        // Kinds do not mix: notes win, then signs, unless something was selected.
        const kinds = found.map(id => kindOf(app.document, id));
        const wanted = previous.length ? kindOf(app.document, previous[0]) : ["note", "sign", "text"].find(kind => kinds.includes(kind));
        const inside = found.filter((_, i) => kinds[i] === wanted);
        app.select([...new Set([...previous, ...inside])], [{page: index, area: box}]);
      },
      finish(commit) { if (!commit) app.select(previous); },
    };
  }

  // The right button first chooses what is under it, unless it is chosen already.
  area.addEventListener("contextmenu", event => {
    if (event.target.closest(".text-editor, .sign-editor")) return;       // the menu of the browser
    event.preventDefault();
    if (gesture) return;
    area.focus({preventScroll: true});
    const index = view.pageAt(event.clientX, event.clientY);
    if (app.tool === "text") app.setTool("select");
    if (index < 0) return;
    const {x, y} = view.toPage(index, event.clientX, event.clientY), page = view.scene.pages[index];
    const byKey = event.button === 0 && !event.ctrlKey;      // the menu key keeps what is selected
    if (app.tool === "select" && !byKey) {
      const hit = hitTest(page, x, y, selectableIds(app.document), SLACK / view.scale), slot = slotAt(page, x, y);
      if (hit) { if (!app.selection.includes(hit)) app.select([hit]); }
      else if (!slot || !app.chosenMeasures.includes(slot.measure) || !app.chosenStaves.includes(slot.staff)) app.focusOn(slot);
    }
    app.openMenu({page: index, x, y}, event.clientX, event.clientY);
  });

  area.addEventListener("pointerdown", event => {
    if (event.button !== 0 || gesture || (app.onMac && event.ctrlKey)) return;      // on a Mac, a right click
    // Leaves the scroll bars alone.
    const bounds = area.getBoundingClientRect();
    if (event.clientX >= bounds.left + area.clientWidth || event.clientY >= bounds.top + area.clientHeight) return;
    if (event.target.closest(".text-editor, .sign-editor")) return;
    event.preventDefault();
    area.focus({preventScroll: true});   // also ends any text being edited
    const index = view.pageAt(event.clientX, event.clientY);
    if (index < 0) {
      if (app.tool === "notes") return;
      app.setTool("select");
      app.focusOn(null);
      return;
    }
    const {x, y} = view.toPage(index, event.clientX, event.clientY);
    if (app.tool === "notes") { app.input.click(index, x, y, event.shiftKey); return; }
    if (app.tool === "text") {
      app.addTextAt(index, x, y);
      return;
    }
    // With Shift, chosen measures go on to the one that is clicked.
    const slot = slotAt(view.scene.pages[index], x, y);
    if (event.shiftKey && app.focus && slot) { app.focusOn(slot, true); return; }
    const hit = hitTest(view.scene.pages[index], x, y, selectableIds(app.document), SLACK / view.scale);
    let begin;
    if (hit) {
      const selected = app.selection.includes(hit);
      const kind = kindOf(app.document, hit);
      if (event.shiftKey && app.selection.length && kindOf(app.document, app.selection[0]) === kind) {
        app.select(selected ? app.selection.filter(id => id !== hit) : [...app.selection, hit]);
        if (selected) return;
      } else if (!selected) app.select([hit]);
      // Only what is drawn on this page takes part in the drag.
      const here = new Set(selectedOn(view.scene.pages[index], new Set(app.selection)).map(item => item.id));
      begin = () => ({text: startDrag, sign: startSigns, note: startPitch})[kind](event, index, app.selection.filter(id => here.has(id)));
    } else {
      const previous = event.shiftKey ? app.selection : [];
      if (previous.length) app.select(previous);
      else {
        app.focusOn(slot);
        if (slot) app.openPalette("measures");
      }
      begin = () => startArea(event, index, previous);
    }
    area.setPointerCapture(event.pointerId);
    gesture = {pointer: event.pointerId, x: event.clientX, y: event.clientY, begin,
      update: null, finish: () => {}};
  });

  area.addEventListener("pointerleave", () => { if (app.tool === "notes") app.input.hover(-1); });
  area.addEventListener("pointermove", event => {
    if (app.tool === "notes") {
      const index = view.pageAt(event.clientX, event.clientY);
      const {x, y} = view.toPage(Math.max(0, index), event.clientX, event.clientY);
      app.input.hover(index, x, y);
      return;
    }
    if (event.pointerId !== gesture?.pointer) return;
    if (!gesture.update) {
      if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < DRAG_START) return;
      Object.assign(gesture, gesture.begin());
    }
    gesture.update(event);
  });
  area.addEventListener("pointerup", event => { if (event.pointerId === gesture?.pointer) finish(true); });
  area.addEventListener("pointercancel", event => { if (event.pointerId === gesture?.pointer) finish(false); });

  area.addEventListener("dblclick", event => {
    const index = view.pageAt(event.clientX, event.clientY);
    if (index < 0 || event.target.closest(".text-editor, .sign-editor")) return;
    const {x, y} = view.toPage(index, event.clientX, event.clientY);
    const hit = hitTest(view.scene.pages[index], x, y, selectableIds(app.document), SLACK / view.scale);
    if (!hit || app.tool !== "select") return;
    const kind = kindOf(app.document, hit);
    if (kind === "text") app.editText(app.document.freeItems.find(item => item.id === hit), index);
    else if (kind === "sign") app.writer.editSign(hit);
  });

  // A pinch on a trackpad arrives as a wheel event with ctrlKey.
  area.addEventListener("wheel", event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const amount = Math.max(-50, Math.min(50, event.deltaY));
    app.setZoom(view.scale / app.fullScale * Math.exp(-amount / 100), event.clientX, event.clientY);
  }, {passive: false});

  return {cancel() { const active = Boolean(gesture); finish(false); return active; }, get active() { return Boolean(gesture); }};
}
