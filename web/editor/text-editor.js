// Edits a text item in place, with a text area laid over the page.
import {placeText} from "../layout/free-items.js";
import {LINE_HEIGHT, MM_PER_POINT} from "../layout/text-metrics.js";
import textFont from "../data/text-font.js";

const TEXT_ALIGN = {"margin-left": "left", center: "center", "margin-right": "right"};

// Calls done(text), or done(null) when the user cancels.
export function openTextEditor(view, item, index, page, label, done) {
  const {scale} = view;
  const area = document.createElement("textarea");
  area.className = "text-editor";
  area.setAttribute("aria-label", label);
  area.spellcheck = false;
  area.value = item.text;
  Object.assign(area.style, {
    fontFamily: `'${textFont.family}', serif`,
    fontSize: `${item.font.size * MM_PER_POINT * scale}px`,
    lineHeight: LINE_HEIGHT,
    fontWeight: item.font.bold ? "bold" : "normal",
    fontStyle: item.font.italic ? "italic" : "normal",
    textAlign: TEXT_ALIGN[item.anchor.h],
  });

  const fit = () => {
    const [x, y, width, height] = placeText({...item, text: area.value}, page).box;
    // Room for the caret and for letters that kerning makes wider.
    const room = item.font.size * MM_PER_POINT;
    const extra = {left: 0, center: room / 2, right: room}[TEXT_ALIGN[item.anchor.h]];
    Object.assign(area.style, {
      left: `${(x - extra) * scale}px`, top: `${y * scale}px`,
      width: `${(width + room) * scale}px`, height: `${height * scale}px`});
  };
  let open = true;
  const close = text => {
    if (!open) return;
    open = false;
    area.remove();
    done(text);
  };
  area.addEventListener("input", fit);
  area.addEventListener("blur", () => close(area.value));
  area.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Escape") close(null);
    else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) close(area.value);
    else return;
    event.preventDefault();
    view.container.focus({preventScroll: true});
  });
  view.pages[index].append(area);
  fit();
  area.focus();
  area.select();
}
