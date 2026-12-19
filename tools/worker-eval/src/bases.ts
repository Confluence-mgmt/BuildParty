// Base games: a clean copy of a kit or a Summer template, plus the eval's
// GameSoul and style bible (the reviewer reads them), plus a task's
// setup.diff (bug-fix tasks start from a broken game).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { BASE_FILES_DIR, VENDOR_SYNC } from "./paths.ts";
import { baseDir, type Base, type Task } from "./tasks.ts";

/** Never copied from a base or a worker copy: build caches and test-only addons. */
const SKIP = [".godot", ".import-cache", "addons/gut", "addons/buildparty_ci", "addons/buildparty_eval", "build"];

export function skipped(rel: string): boolean {
  const p = rel.split(sep).join("/");
  return SKIP.some((s) => p === s || p.startsWith(s + "/"));
}

export function copyGame(from: string, to: string): string {
  if (existsSync(to)) rmSync(to, { recursive: true, force: true });
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: (src) => !skipped(relative(from, src)) });
  return to;
}

/** Fetch an on-demand Summer template once (scripts/vendor/sync.sh fetch). */
export function ensureFetched(base: Base): void {
  if (!base.fetch || existsSync(join(baseDir(base), "project.godot"))) return;
  const r = spawnSync(VENDOR_SYNC, ["fetch", base.fetch], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`fetching ${base.fetch} failed: ${r.stderr || r.stdout}`);
}

/** A git-style diff (a/ b/ prefixes, paths from the game root) applied to dir. */
export function applyDiff(dir: string, diffFile: string): void {
  const r = spawnSync("git", ["apply", "--whitespace=nowarn", "--binary", diffFile], { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_DIR: "/nonexistent", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(`git apply ${diffFile} failed in ${dir}: ${r.stderr}`);
}

/** The game a task starts from: base, eval GameSoul + style bible, setup.diff. */
export function prepareBase(task: Task, bases: Record<string, Base>, dest: string): string {
  const base = bases[task.base];
  ensureFetched(base);
  copyGame(baseDir(base), dest);
  const extra = join(BASE_FILES_DIR, task.base);
  if (existsSync(extra)) {
    for (const name of readdirSync(extra)) cpSync(join(extra, name), join(dest, name), { recursive: true });
  }
  if (task.setup) applyDiff(dest, task.setup);
  return dest;
}

/** The base with the task's reference solution applied. */
export function prepareReference(task: Task, bases: Record<string, Base>, dest: string): string {
  prepareBase(task, bases, dest);
  applyDiff(dest, task.reference);
  return dest;
}
