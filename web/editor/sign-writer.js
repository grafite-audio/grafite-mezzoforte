// Writes lyrics, chord symbols and words in place, in a small field over the
// page that moves from note to note.
import {textWidth} from "../layout/text-metrics.js";
import textFont from "../data/text-font.js";
import {selectedOn} from "./geometry.js";
import {locate} from "./notes.js";
import {findSign, lyricOf, markOf, neighbour, nextSung, setLyric, setMark, setSignText} from "./signs.js";

const HELP = {
  lyric: verse => `Lyrics, verse ${verse}: Space goes to the next note, - divides a word, _ holds the syllable, ↑ and ↓ change verse, Esc ends.`,
  chord: () => "Chord symbols: Space goes to the next note, Esc ends.",
};
const SIZE = {lyric: 2, chord: 2.2, direction: 2};      // staff spaces, as printed

export class SignWriter {
  #close = null;
  constructor(app) { this.app = app; }
  get active() { return this.#close !== null; }

  lyrics(id, verse = 1) {
    const {app} = this;
    const {event} = locate(app.document, id);
    if (!event.notes) { app.fail("Select a note to sing."); return; }
    const old = lyricOf(app.document, id, verse);
    // A verse goes on from the one that is there: hyphens stay as they are.
    let after = old?.hyphen ? "hyphen" : old?.extend ? "extend" : null;
    const write = content => app.commit("Write lyrics", setLyric(app.document, id, verse, content.trim() || null, after));
    const go = (step, field) => {
      if (!write(field.value)) return;
      const next = nextSung(app.document, id, step);
      if (next) this.lyrics(next, verse); else this.#end(id);
    };
    this.#open(id, "lyric", {value: old?.text ?? "", verse, label: `Syllable, verse ${verse}`, done: write,
      paste: text => this.#pasteLyrics(id, verse, text),
      key: (key, field) => {
        const end = field.selectionStart === field.value.length;
        if (key === " " || key === "Tab") { if (after === "hyphen") after = null; go(1, field); }
        else if (key === "-" && field.value) { after = "hyphen"; go(1, field); }
        else if (key === "_" && field.value) { after = "extend"; go(1, field); }
        else if (key === "-" || key === "_") go(1, field);     // the word or line runs over this note
        else if (key === "ArrowRight" && end) go(1, field);
        else if ((key === "ArrowLeft" && field.selectionEnd === 0) || (key === "Backspace" && !field.value)) go(-1, field);
        else if (key === "ArrowDown") { if (write(field.value)) this.lyrics(id, Math.min(20, verse + 1)); }
        else if (key === "ArrowUp") { if (write(field.value)) this.lyrics(id, Math.max(1, verse - 1)); }
        else return false;
        return true;
      }});
  }
  // "Twin-kle, twin-kle" fills one note for each syllable.
  #pasteLyrics(id, verse, text) {
    const {app} = this;
    const syllables = text.trim().split(/\s+/).flatMap(word => {
      const pieces = word.split("-").filter(Boolean);
      return pieces.map((piece, i) => [piece, i < pieces.length - 1 ? "hyphen" : null]);
    });
    if (syllables.length < 2) return false;
    let next = id, last = id;
    for (const [content, after] of syllables) {
      if (!next || !app.commit("Write lyrics", setLyric(app.document, next, verse, content, after), {mergeKey: `lyrics ${id} ${verse}`})) break;
      last = next;
      next = nextSung(app.document, next, 1);
    }
    this.#end(last);
    if (!next) app.fail("Some syllables may be missing: the notes ended first.");
    return true;
  }

  chords(id) {
    const {app} = this;
    const write = content => app.commit("Write chord symbol", setMark(app.document, "chord", id, content.trim()));
    const go = (step, field) => {
      if (!write(field.value)) return;
      const next = neighbour(app.document, id, step);
      if (next) this.chords(next); else this.#end(id);
    };
    this.#open(id, "chord", {value: markOf(app.document, "chord", id)?.text ?? "", label: "Chord symbol", done: write,
      key: (key, field) => {
        if (key === " " || key === "Tab") go(1, field);
        else if (key === "Backspace" && !field.value) go(-1, field);
        else return false;
        return true;
      }});
  }

  words(id) {
    const {app} = this;
    this.#open(id, "direction", {value: markOf(app.document, "direction", id)?.text ?? "", label: "Words for the player",
      done: content => app.commit("Write words", setMark(app.document, "direction", id, content.trim()))});
  }

  editSign(id) {
    const {app} = this;
    const {type, value} = findSign(app.document, id);
    if (value.text === undefined) return;
    this.#open(id, type, {value: value.text, label: "Text of the sign", done: content =>
      app.commit("Change sign", setSignText(app.document, id, type === "tempo" && !content.trim() ? value.text : content.trim()))});
  }

  #end(id) {
    this.#close?.(false);
    this.app.select([id]);
  }

  // Where the field goes, in page millimetres: {index, x, y}.
  #placeOf(id, type) {
    const {pages} = this.app.view.scene;
    const index = pages.findIndex(page => selectedOn(page, new Set([id])).length);
    if (index < 0) return null;
    const [{box}] = selectedOn(pages[index], new Set([id]));
    if (findSign(this.app.document, id)) return {index, x: box[0], y: box[1] + box[3] / 2, centred: false};
    const {voice, event} = locate(this.app.document, id);
    const slot = pages[index].slots.find(item => item.measure === voice.measure && item.staff === voice.staff);
    const [, top, , height] = slot.box, space = height / 4;
    if (type === "lyric") {
      // On the line of the words that are there already.
      const [first] = pages[index].layers.flatMap(layer => layer.items).filter(item => item.role === "lyric" &&
        item.box[1] > top + height && item.box[1] < top + height + 12 * space).map(item => item.box[1] + item.box[3] / 2).sort((a, b) => a - b);
      const head = event.notes ? box[0] + box[2] / 2 : box[0];
      return {index, x: head, y: first ?? Math.max(top + height + 3 * space, box[1] + box[3] + 2 * space), centred: true};
    }
    const y = type === "chord" ? Math.min(top - 3 * space, box[1] - 2 * space) : Math.max(top + height + 3 * space, box[1] + box[3] + 2 * space);
    return {index, x: box[0], y, centred: false};
  }

  // done(text) is called when the field closes by itself or with Enter; key()
  // handles the keys that lead to another note.
  #open(id, type, {value, label, done, key = () => false, paste = () => false, verse = 1}) {
    this.#close?.(false);
    const {app} = this, {view} = app;
    app.select([id]);
    const place = this.#placeOf(id, type);
    if (!place) return;
    const {scale} = view, space = app.document.style.staffHeight / 4;
    const size = Math.max((SIZE[type] ?? 2) * space, 12 / scale);     // readable at any zoom
    const field = document.createElement("input");
    field.className = "sign-editor";
    field.type = "text";
    field.maxLength = type === "lyric" ? 100 : 200;
    field.setAttribute("aria-label", label);
    field.autocomplete = "off";
    field.spellcheck = false;
    field.value = value;
    const fit = () => {
      const width = Math.max(textWidth(field.value, size) + size, size * 2.5);
      const row = type === "lyric" ? (verse - 1) * 2.4 * space : 0;
      Object.assign(field.style, {width: `${width * scale}px`, height: `${size * 1.3 * scale}px`,
        left: `${(place.x - (place.centred ? width / 2 : size * 0.1)) * scale}px`, top: `${(place.y - size * 0.65 + row) * scale}px`});
    };
    Object.assign(field.style, {fontFamily: `'${textFont.family}', serif`, fontSize: `${size * scale}px`,
      textAlign: place.centred ? "center" : "left", fontStyle: type === "direction" ? "italic" : "normal"});
    const close = commit => {
      if (this.#close !== close) return;
      this.#close = null;
      field.remove();
      if (commit) done(field.value);
    };
    this.#close = close;
    field.addEventListener("input", fit);
    field.addEventListener("blur", () => close(true));
    field.addEventListener("paste", event => { if (paste(event.clipboardData.getData("text"))) event.preventDefault(); });
    field.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" || event.key === "Enter") {
        close(event.key === "Enter" || type === "lyric" || type === "chord");
        view.container.focus({preventScroll: true});
      } else if (!key(event.key, field)) return;
      event.preventDefault();
      if (!this.active) view.container.focus({preventScroll: true});
    });
    view.pages[place.index].append(field);
    fit();
    field.focus({preventScroll: true});
    field.select();
    const row = [place.x, place.y - size, size * 3, size * 2];
    view.reveal(place.index, row);
    if (HELP[type]) app.say(HELP[type](verse));
  }
}
