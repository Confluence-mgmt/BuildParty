// Worker copies: each worker attempt edits its own copy of the game folder.
// Only after checks and the judge pass are its changes merged back, like
// Genex's worker_start / mark-used flow (we copy folders instead of using git
// worktrees, because a game folder is not always its own git repo yet).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/**
 * Paths (relative to the game root) the harness never copies, diffs or merges.
 * `.git` (T-28): a game workspace is a worktree of its store repo; worker
 * copies never get its link, so a worker cannot touch the game's history.
 */
export const IGNORED = [".git", ".godot", "addons/buildparty_ci", ".import", ".buildparty/attempts"];
/** Copied into worker copies (so checks can run offline) but never diffed or merged. */
export const COPY_ONLY = ["addons/gut"];

function isIgnored(rel: string, extra: string[] = []): boolean {
  const parts = rel.split(sep).join("/");
  // T-28: a `.git` at any depth (a nested repo's config could run commands when the store commits).
  if (parts.split("/").some((seg) => seg.toLowerCase() === ".git")) return true;
  return [...IGNORED, ...extra].some((p) => parts === p || parts.startsWith(p + "/"));
}

export function createWorkerCopy(gameDir: string, copyDir: string): string {
  if (existsSync(copyDir)) rmSync(copyDir, { recursive: true, force: true });
  mkdirSync(dirname(copyDir), { recursive: true });
  cpSync(gameDir, copyDir, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => !isIgnored(relative(gameDir, src)),
  });
  return copyDir;
}

/** Every tracked file under root, relative, sorted. Symlinks are listed, not followed. */
export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const rel = relative(root, abs);
      if (isIgnored(rel, COPY_ONLY)) continue;
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(abs);
      else out.push(rel.split(sep).join("/"));
    }
  };
  if (existsSync(root)) walk(root);
  return out.sort();
}

function hashFile(p: string): string {
  const st = lstatSync(p);
  if (st.isSymbolicLink()) return "link:" + readlinkSync(p);
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

/**
 * T-23: one hash for a game tree (every tracked file's path and content, the
 * same files listFiles sees). The merge queue reuses a gate result only when
 * its candidate has the same tree the gates ran on.
 */
export function treeHash(root: string): string {
  const h = createHash("sha256");
  for (const f of listFiles(root)) h.update(f).update("\0").update(hashFile(join(root, f))).update("\n");
  return h.digest("hex");
}

export interface Changes {
  added: string[];
  modified: string[];
  deleted: string[];
}

export function changedFiles(baseDir: string, copyDir: string): Changes {
  const base = new Set(listFiles(baseDir));
  const copy = new Set(listFiles(copyDir));
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  for (const f of copy) {
    if (!base.has(f)) added.push(f);
    else if (hashFile(join(baseDir, f)) !== hashFile(join(copyDir, f))) modified.push(f);
  }
  for (const f of base) if (!copy.has(f)) deleted.push(f);
  return { added, modified, deleted };
}

export function allChanged(c: Changes): string[] {
  return [...c.added, ...c.modified, ...c.deleted].sort();
}

/** Unified diff of the worker copy against the base, as text (git diff --no-index). */
export function diffText(baseDir: string, copyDir: string, changes: Changes): string {
  let out = "";
  for (const f of allChanged(changes)) {
    const a = changes.added.includes(f) ? "/dev/null" : join(baseDir, f);
    const b = changes.deleted.includes(f) ? "/dev/null" : join(copyDir, f);
    const r = spawnSync("git", ["diff", "--no-index", "--no-color", "--", a, b], { encoding: "utf8" });
    out += (r.stdout || "")
      .split(baseDir + "/").join("a/")
      .split(copyDir + "/").join("b/");
  }
  return out;
}

/** Changed paths in the copy that are symlinks (never merged). */
export function changedSymlinks(copyDir: string, changes: Changes): string[] {
  return [...changes.added, ...changes.modified].filter((f) => lstatSync(join(copyDir, f)).isSymbolicLink());
}

/**
 * The worker's changes, read once, before any check runs code in the copy.
 * The merge writes exactly these bytes, so what lands is what was diffed and
 * judged, whatever the copy looks like after the checks.
 */
export interface Snapshot {
  changes: Changes;
  contents: Map<string, Buffer>;
}

export function snapshot(copyDir: string, changes: Changes): Snapshot {
  const contents = new Map<string, Buffer>();
  for (const f of [...changes.added, ...changes.modified]) {
    const src = join(copyDir, f);
    if (lstatSync(src).isSymbolicLink()) throw new Error(`refusing to snapshot symlink ${f}`);
    contents.set(f, readFileSync(src));
  }
  return { changes, contents };
}

/** Apply a passing worker snapshot onto the game folder. */
export function mergeBack(snap: Snapshot, gameDir: string): void {
  const { changes, contents } = snap;
  for (const [f, data] of contents) {
    const dest = join(gameDir, f);
    assertInside(gameDir, dest);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
  }
  for (const f of changes.deleted) {
    const dest = join(gameDir, f);
    assertInside(gameDir, dest);
    rmSync(dest, { force: true });
  }
}

export function assertInside(root: string, p: string): void {
  const rel = relative(root, p);
  if (rel === "" || rel.startsWith("..") || rel.startsWith(sep) || /^[a-zA-Z]:/.test(rel)) {
    throw new Error(`path ${p} is outside ${root}`);
  }
}

export function isGameDir(dir: string): boolean {
  return existsSync(join(dir, "project.godot")) && statSync(dir).isDirectory();
}
