// Undo and redo over transactions. One user action is one transaction.
// Documents are immutable and share unchanged parts, so each step simply
// keeps the document before and after it.
import {applyOperations} from "./operations.js";
import {DocumentError, validateDocument} from "./document.js";

export class History {
  #undo = [];
  #redo = [];
  #saved;
  #limit;
  #listeners = new Set();

  // saved: false marks a document that no file holds yet, such as a recovered one.
  constructor(document, {limit = 1000, saved = true} = {}) {
    this.document = document;
    this.#saved = saved ? document : null;
    this.#limit = limit;
  }

  get undoLabel() { return this.#undo.at(-1)?.label ?? null; }
  get redoLabel() { return this.#redo.at(-1)?.label ?? null; }
  get modified() { return this.document !== this.#saved; }

  // Writing a file takes time: the document may have changed since.
  markSaved(document = this.document) {
    this.#saved = document;
    this.#notify();
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify() { for (const listener of this.#listeners) listener(this); }

  // An invalid transaction throws and changes nothing. Consecutive commits
  // with the same mergeKey, such as arrow-key nudges, become one undo step.
  // `from` is the document before the last step: the operations start there and
  // take the place of that step.
  commit(label, operations, {mergeKey = null, from = null} = {}) {
    if (!operations.length) return;
    if (from && this.#undo.at(-1)?.before !== from) throw new Error("only the last step can be written again");
    const before = from ?? this.document;
    const after = applyOperations(before, operations);
    const errors = validateDocument(after);
    if (errors.length) throw new DocumentError(errors);
    const last = this.#undo.at(-1);
    if (from) Object.assign(last, {label, mergeKey, after});
    else if (mergeKey !== null && last?.mergeKey === mergeKey && last.after === before && before !== this.#saved)
      last.after = after;
    else {
      this.#undo.push({label, mergeKey, before, after});
      if (this.#undo.length > this.#limit) this.#undo.shift();
    }
    this.#redo.length = 0;
    this.document = after;
    this.#notify();
  }

  undo() {
    const step = this.#undo.pop();
    if (!step) return false;
    // A later commit must not merge into a step that has been undone.
    this.#redo.push({...step, mergeKey: null});
    this.document = step.before;
    this.#notify();
    return true;
  }

  redo() {
    const step = this.#redo.pop();
    if (!step) return false;
    this.#undo.push(step);
    this.document = step.after;
    this.#notify();
    return true;
  }
}
