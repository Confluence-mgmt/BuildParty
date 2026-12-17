/**
 * What changed between the running game and the merged one (T-20). Plain
 * file trees: the live copy LiveReload keeps and the game folder the harness
 * merged into. Paths are relative, with forward slashes.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Never part of a game's runtime: build caches, tests, docs, CI addons. */
const SKIP_DIRS = new Set([".godot", ".git", ".buildparty", "build", "tests", "tools", "node_modules"]);
const SKIP_PREFIX = ["addons/gut/", "addons/buildparty_ci/"];
const SKIP_EXT = [".md", ".txt.bak", ".orig"];

export interface GameDiff {
  changed: string[];
  added: string[];
  removed: string[];
}

export function isRuntimePath(rel: string): boolean {
  const parts = rel.split("/");
  // Build caches, tests and tools only at the game's root: res://levels/build/ is game content.
  if (parts.length > 1 && SKIP_DIRS.has(parts[0]!)) return false;
  if (parts.slice(0, -1).some((p) => p.startsWith("."))) return false;
  if (SKIP_PREFIX.some((p) => rel.startsWith(p))) return false;
  const name = parts[parts.length - 1]!;
  if (name.startsWith(".")) return false;
  return !SKIP_EXT.some((e) => name.endsWith(e)) && !/^(LICENSE|KIT\.md|README)/.test(name);
}

/** Relative paths of every runtime file under dir. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!(rel === "" && SKIP_DIRS.has(e.name)) && !e.name.startsWith(".")) walk(r);
      } else if (e.isFile() && isRuntimePath(r)) out.push(r);
    }
  };
  walk("");
  return out.sort();
}

function sameFile(a: string, b: string): boolean {
  const sa = statSync(a);
  const sb = statSync(b);
  if (sa.size !== sb.size) return false;
  return hash(a) === hash(b);
}

export function hash(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function diffGames(oldDir: string, newDir: string): GameDiff {
  const before = new Set(listFiles(oldDir));
  const after = listFiles(newDir);
  const d: GameDiff = { changed: [], added: [], removed: [] };
  for (const f of after) {
    if (!before.has(f)) d.added.push(f);
    else if (!sameFile(join(oldDir, f), join(newDir, f))) d.changed.push(f);
    before.delete(f);
  }
  // T-26: Godot writes x.gd.uid when it imports a build; LiveReload's live copy is
  // imported, the game folder may not be. A uid file only the live copy has,
  // next to a script the folder still holds unchanged, is not a change (as a
  // "removed" Reload or autoload script it would force a restart for nothing).
  d.removed = [...before]
    .filter((f) => {
      if (!f.endsWith(".uid")) return true;
      const res = f.slice(0, -4);
      return !(existsSync(join(newDir, res)) && existsSync(join(oldDir, res)) && !d.changed.includes(res));
    })
    .sort();
  return d;
}

/** Godot keeps an import file (x.png.import) and a uid file (x.gd.uid) next to a resource: both count as the resource. */
export function resourceOf(rel: string, dir: string): string {
  for (const ext of [".import", ".uid"]) {
    if (rel.endsWith(ext) && existsSync(join(dir, rel.slice(0, -ext.length)))) return rel.slice(0, -ext.length);
  }
  return rel;
}

export function isEmpty(d: GameDiff): boolean {
  return d.changed.length + d.added.length + d.removed.length === 0;
}
