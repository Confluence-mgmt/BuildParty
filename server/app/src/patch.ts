/**
 * JSON Patch (RFC 6902 subset: add, remove, replace) between two JSON values.
 * The party server sends these as `state` messages; clients apply them in seq
 * order (T-11). Arrays are diffed index by index, then the tail is added or
 * removed from the end, so the ops are valid when applied in order.
 */
import type { JsonPatchOp } from "@buildparty/protocol";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const esc = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");
const unesc = (key: string) => key.replace(/~1/g, "/").replace(/~0/g, "~");

function isObject(v: unknown): v is Record<string, Json> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function diff(before: unknown, after: unknown, path = "", out: JsonPatchOp[] = []): JsonPatchOp[] {
  if (Object.is(before, after)) return out;
  if (Array.isArray(before) && Array.isArray(after)) {
    const common = Math.min(before.length, after.length);
    for (let i = 0; i < common; i++) diff(before[i], after[i], `${path}/${i}`, out);
    for (let i = common; i < after.length; i++) out.push({ op: "add", path: `${path}/${i}`, value: after[i] });
    for (let i = before.length - 1; i >= after.length; i--) out.push({ op: "remove", path: `${path}/${i}` });
    return out;
  }
  if (isObject(before) && isObject(after)) {
    for (const key of Object.keys(before)) {
      if (!(key in after) || after[key] === undefined) {
        if (before[key] !== undefined) out.push({ op: "remove", path: `${path}/${esc(key)}` });
      }
    }
    for (const key of Object.keys(after)) {
      if (after[key] === undefined) continue;
      const p = `${path}/${esc(key)}`;
      if (!(key in before) || before[key] === undefined) out.push({ op: "add", path: p, value: after[key] });
      else diff(before[key], after[key], p, out);
    }
    return out;
  }
  out.push({ op: "replace", path, value: after });
  return out;
}

/** Applies ops to a deep copy of `doc` and returns it. Throws on a bad path. */
export function applyPatch<T>(doc: T, ops: readonly JsonPatchOp[]): T {
  let root: unknown = structuredClone(doc);
  for (const op of ops) {
    if (op.path === "") {
      if (op.op === "remove") throw new Error("cannot remove the root");
      root = structuredClone(op.value);
      continue;
    }
    const keys = op.path.slice(1).split("/").map(unesc);
    if (keys.includes("__proto__")) throw new Error(`bad key in ${op.path}`);
    const last = keys.pop()!;
    let parent: any = root;
    for (const k of keys) {
      parent = Array.isArray(parent) ? parent[Number(k)] : parent?.[k];
      if (parent === undefined || parent === null || typeof parent !== "object") throw new Error(`bad path ${op.path}`);
    }
    if (Array.isArray(parent)) {
      const i = last === "-" ? parent.length : Number(last);
      if (!Number.isInteger(i) || i < 0 || i > parent.length || (op.op !== "add" && i >= parent.length)) throw new Error(`bad index in ${op.path}`);
      if (op.op === "add") parent.splice(i, 0, structuredClone(op.value));
      else if (op.op === "remove") parent.splice(i, 1);
      else {
        if (i >= parent.length) throw new Error(`nothing to replace at ${op.path}`);
        parent[i] = structuredClone(op.value);
      }
    } else {
      if (last === "__proto__") throw new Error(`bad key in ${op.path}`);
      if (op.op === "remove") {
        if (!Object.hasOwn(parent, last)) throw new Error(`nothing to remove at ${op.path}`);
        delete parent[last];
      } else {
        if (op.op === "replace" && !Object.hasOwn(parent, last)) throw new Error(`nothing to replace at ${op.path}`);
        parent[last] = structuredClone(op.value);
      }
    }
  }
  return root as T;
}
