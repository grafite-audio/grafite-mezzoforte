// Three operations change a document:
//
//   {op: "insert", path: ["freeItems"], value: {id: "t1", ...}, before: "t2" | null}
//   {op: "remove", path: ["freeItems", "#t1"]}   or   ["measures", "#m1", "key"]
//   {op: "set",    path: ["freeItems", "#t1", "anchor", "dx"], value: 3}
//
// A path segment starting with "#" selects a list member by id, never by
// position. Documents are never modified in place: the result shares every
// untouched part with the original, so keeping old versions for undo is cheap.

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

export class OperationError extends Error {
  constructor(message, path) {
    super(`${message} at ${path.join("/") || "document"}`);
    this.name = "OperationError";
  }
}

const isObject = node => node !== null && typeof node === "object" && !Array.isArray(node);

function indexOf(list, segment, path) {
  if (!segment.startsWith("#")) throw new OperationError("List members need #id", path);
  const index = list.findIndex(item => item?.id === segment.slice(1));
  if (index < 0) throw new OperationError(`Missing "${segment}"`, path);
  return index;
}

// Rebuilds the objects along the path and lets change() replace the target.
function update(node, path, change, depth = path.length, at = 0) {
  if (at === depth) return change(node);
  const segment = path[at];
  if (Array.isArray(node)) {
    const index = indexOf(node, segment, path);
    return node.with(index, update(node[index], path, change, depth, at + 1));
  }
  if (!isObject(node) || !Object.hasOwn(node, segment))
    throw new OperationError(`Missing "${segment}"`, path);
  return {...node, [segment]: update(node[segment], path, change, depth, at + 1)};
}

const updateParent = (document, path, change) =>
  update(document, path, node => change(node, path.at(-1)), path.length - 1);

function valueOf({value, path}) {
  if (value === undefined) throw new OperationError("Missing value", path);
  return structuredClone(value);
}

const HANDLERS = {
  insert(document, operation) {
    const {path, before = null} = operation;
    const value = valueOf(operation);
    if (typeof value?.id !== "string") throw new OperationError("Inserted value needs an id", path);
    return update(document, path, list => {
      if (!Array.isArray(list)) throw new OperationError("Not a list", path);
      const index = before === null ? list.length : indexOf(list, "#" + before, path);
      return list.toSpliced(index, 0, value);
    });
  },
  remove(document, {path}) {
    return updateParent(document, path, (node, last) => {
      if (Array.isArray(node)) return node.toSpliced(indexOf(node, last, path), 1);
      if (!isObject(node) || !Object.hasOwn(node, last)) throw new OperationError("Nothing to remove", path);
      const {[last]: _, ...rest} = node;
      return rest;
    });
  },
  set(document, operation) {
    const {path} = operation;
    const value = valueOf(operation);
    return updateParent(document, path, (node, last) => {
      if (Array.isArray(node)) {
        const index = indexOf(node, last, path);
        if (value?.id !== node[index].id) throw new OperationError("An id cannot change", path);
        return node.with(index, value);
      }
      if (!isObject(node)) throw new OperationError("Cannot set a value", path);
      if (last === "id") throw new OperationError("An id cannot change", path);
      return {...node, [last]: value};
    });
  },
};

// Applies operations in order and returns the new document. The original is
// untouched, so a failure half way has no effect.
export function applyOperations(document, operations) {
  for (const operation of operations) {
    const path = operation?.path;
    if (!Object.hasOwn(HANDLERS, operation?.op) || !Array.isArray(path) || !path.length ||
        !path.every(segment => typeof segment === "string" && !FORBIDDEN.has(segment)))
      throw new OperationError("Invalid operation", []);
    document = HANDLERS[operation.op](document, operation);
  }
  return document;
}
