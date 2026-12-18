// make-diff: write a reference solution or a setup bug as a git-style diff
// (a/ and b/ prefixes, paths from the game root), from two game folders.
import { spawnSync } from "node:child_process";
import { basename, dirname, resolve } from "node:path";
import { skipped } from "./bases.ts";

export function makeDiff(fromDir: string, toDir: string): string {
  const from = resolve(fromDir);
  const to = resolve(toDir);
  if (dirname(from) !== dirname(to)) throw new Error("make-diff: put both folders side by side (same parent)");
  const r = spawnSync("git", ["diff", "--no-index", "--binary", "--no-color", "--no-renames", "--", basename(from), basename(to)], {
    cwd: dirname(from), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_DIR: "/nonexistent" },
  });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git diff failed: ${r.stderr}`);
  const a = basename(from);
  const b = basename(to);
  // Drop files the eval never compares (import caches, test addons).
  const parts = r.stdout.split(/^(?=diff --git )/m).filter((p) => p.startsWith("diff --git "));
  return parts
    .map((p) => [a, b].reduce((q, d) => q.split(`a/${d}/`).join("a/").split(`b/${d}/`).join("b/"), p))
    .filter((p) => {
      const m = /^diff --git a\/(\S+) b\//.exec(p);
      return m && !skipped(m[1]);
    })
    .join("");
}
