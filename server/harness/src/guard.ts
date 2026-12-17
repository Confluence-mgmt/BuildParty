// Worker tool guard: the only thing standing between a worker agent and the
// rest of the disk. A worker may read and write inside its own copy, read the
// skill folders it was given, and nothing else. Shell, web and sub-agent tools
// are refused outright. Used both as the Agent SDK's canUseTool callback and as
// a PreToolUse hook, so a tool call is checked even if one path is skipped.
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export const WORKER_TOOLS = ["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "NotebookEdit"] as const;
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read", "Glob", "Grep"]);

export type GuardDecision = { allow: true } | { allow: false; reason: string };

/** Resolve symlinks on the longest existing prefix, so links cannot escape. */
export function realResolve(p: string): string {
  let cur = resolve(p);
  const rest: string[] = [];
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    rest.unshift(cur.slice(parent.length + 1));
    cur = parent;
  }
  const base = existsSync(cur) ? realpathSync(cur) : cur;
  return rest.length ? resolve(base, ...rest) : base;
}

export function within(root: string, p: string): boolean {
  const rel = relative(realResolve(root), realResolve(p));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(sep));
}

export function makeWorkerGuard(copyDir: string, readRoots: string[] = []) {
  const pathOf = (tool: string, input: Record<string, unknown>): string | undefined => {
    const raw = (input.file_path ?? input.notebook_path ?? input.path) as string | undefined;
    if (raw === undefined) return READ_TOOLS.has(tool) ? copyDir : undefined;
    return isAbsolute(raw) ? raw : resolve(copyDir, raw);
  };
  return function check(tool: string, input: Record<string, unknown>): GuardDecision {
    if (!(WORKER_TOOLS as readonly string[]).includes(tool)) {
      return { allow: false, reason: `tool ${tool} is not available to workers` };
    }
    const p = pathOf(tool, input);
    if (!p) return { allow: false, reason: `${tool} needs a file path` };
    if (WRITE_TOOLS.has(tool)) {
      return within(copyDir, p) ? { allow: true } : { allow: false, reason: `write outside the worker copy: ${p}` };
    }
    if (within(copyDir, p) || readRoots.some((r) => within(r, p))) return { allow: true };
    return { allow: false, reason: `read outside the worker copy: ${p}` };
  };
}
