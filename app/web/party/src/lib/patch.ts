import type { JsonPatchOp } from "@buildparty/protocol";

/** RFC 6901 pointer to segments ("" is the whole document). */
function segments(path: string): string[] {
  if (path === "") return [];
  if (!path.startsWith("/")) throw new Error(`bad JSON pointer: ${path}`);
  return path
    .slice(1)
    .split("/")
    .map((s) => {
      const seg = s.replace(/~1/g, "/").replace(/~0/g, "~");
      if (FORBIDDEN.has(seg)) throw new Error(`refused path segment: ${seg}`);
      return seg;
    });
}

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const INDEX = /^(0|[1-9][0-9]*)$/;

function index(key: string): number {
  if (!INDEX.test(key)) throw new Error(`bad array index: ${key}`);
  return Number(key);
}

type Container = Record<string, unknown> | unknown[];

function isContainer(x: unknown): x is Container {
  return typeof x === "object" && x !== null;
}

/**
 * Applies the protocol's JSON Patch subset (add, remove, replace) and returns a
 * new document. The input is not mutated, so React sees changed references.
 */
export function applyPatch<T>(doc: T, ops: readonly JsonPatchOp[]): T {
  let root: unknown = structuredClone(doc);
  for (const op of ops) {
    const segs = segments(op.path);
    if (segs.length === 0) {
      if (op.op === "remove") throw new Error("cannot remove the whole document");
      root = structuredClone(op.value);
      continue;
    }
    let parent: unknown = root;
    for (const s of segs.slice(0, -1)) {
      if (!isContainer(parent)) throw new Error(`path not found: ${op.path}`);
      parent = Array.isArray(parent) ? parent[index(s)] : Object.hasOwn(parent, s) ? parent[s] : undefined;
    }
    if (!isContainer(parent)) throw new Error(`path not found: ${op.path}`);
    const key = segs.at(-1)!;
    if (Array.isArray(parent)) {
      const i = key === "-" ? parent.length : index(key);
      if (i > parent.length) throw new Error(`bad array index: ${op.path}`);
      if (op.op === "add") parent.splice(i, 0, structuredClone(op.value));
      else if (i >= parent.length) throw new Error(`path not found: ${op.path}`);
      else if (op.op === "remove") parent.splice(i, 1);
      else parent[i] = structuredClone(op.value);
    } else {
      if (op.op !== "add" && !Object.hasOwn(parent, key)) throw new Error(`path not found: ${op.path}`);
      if (op.op === "remove") delete parent[key];
      else parent[key] = structuredClone(op.value);
    }
  }
  return root as T;
}
