/**
 * Live patch or restart (T-20, decision 0020)?
 * - live: scenes, scripts that no autoload uses, resources. A .pck patch goes
 *   into the running world; players stay where they are.
 * - restart: project.godot (autoloads, input map, settings), export presets,
 *   an autoload's script or anything it loads (preload, extends, a class it
 *   names by class_name), or a script's class_name (the
 *   global class list is read once at start). Snapshot, new process, restore.
 * - none: nothing a player runs changed (tests, docs, .buildparty/).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listFiles, resourceOf, type GameDiff } from "./diff.ts";

export type ReloadPath = "none" | "live" | "restart";

export interface Classification {
  path: ReloadPath;
  /** Plain words, one per reason for a restart. */
  reasons: string[];
  /** res:// paths for the patch (changed and added resources). */
  files: string[];
  /** res:// paths that existed before and changed (the undo pack's files). */
  undoFiles: string[];
}

const RESTART_FILES: Record<string, string> = {
  "project.godot": "project settings (project.godot: autoloads, input map, display)",
  "export_presets.cfg": "export settings (export_presets.cfg)",
};

/** Autoload name -> res:// path, from a project.godot. */
export function autoloads(projectGodot: string): Record<string, string> {
  if (!existsSync(projectGodot)) return {};
  const out: Record<string, string> = {};
  let section = "";
  for (const line of readFileSync(projectGodot, "utf8").split("\n")) {
    const s = /^\[(.+)\]\s*$/.exec(line.trim());
    if (s) {
      section = s[1]!;
      continue;
    }
    const m = /^([A-Za-z_][\w]*)="\*?(res:\/\/[^"]+)"/.exec(line.trim());
    if (section === "autoload" && m) out[m[1]!] = m[2]!;
  }
  return out;
}

/** class_name -> res:// path of the script that declares it (the project's global classes). */
export function classIndex(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for (const rel of listFiles(dir)) {
    if (!rel.endsWith(".gd")) continue;
    for (const m of readFileSync(join(dir, rel), "utf8").matchAll(/^class_name\s+(\w+)/gm)) out.set(m[1]!, `res://${rel}`);
  }
  return out;
}

/** GDScript text without comments and string literals (so a word in either is not a use). */
function codeOnly(text: string): string {
  // One left-to-right pass, so a quote inside a comment (or a # inside a
  // string) never opens or hides anything.
  return text.replace(
    /"""(?:[^\\]|\\[\s\S])*?"""|'''(?:[^\\]|\\[\s\S])*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|#[^\n]*/g,
    (m) => (m.startsWith("#") ? "" : '""'),
  );
}

/**
 * The res:// paths a file holds from load time on: a script's preload() and
 * extends "...", the scripts of the global classes (class_name) it names, a
 * scene's or resource's ext_resource. A load() or change_scene_to_file() at
 * run time reads the file again (so it gets the patched one) and does not
 * count.
 */
export function refs(dir: string, resPath: string, classes?: Map<string, string>): string[] {
  const file = join(dir, resPath.replace(/^res:\/\//, ""));
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".gd")) {
    const out = [...text.matchAll(/\b(?:preload\s*\(\s*|^extends\s+)["'](res:\/\/[^"']+)["']/gm)].map((m) => m[1]!);
    if (classes?.size) {
      // A class used by name (extends Foo, Foo.new(), var x: Foo) is compiled in with this script.
      const words = new Set(codeOnly(text).match(/\b[A-Za-z_]\w*\b/g) ?? []);
      for (const [name, path] of classes) if (path !== resPath && words.has(name)) out.push(path);
    }
    return out;
  }
  if (/\.(tscn|tres)$/.test(file)) return [...text.matchAll(/^\[ext_resource[^\]]*\bpath="(res:\/\/[^"]+)"/gm)].map((m) => m[1]!);
  return [];
}

/** The autoloads' scripts and scenes plus everything they reach. */
export function autoloadClosure(dir: string): Map<string, string> {
  const owner = new Map<string, string>();
  const classes = classIndex(dir);
  const queue: [string, string][] = Object.entries(autoloads(join(dir, "project.godot"))).map(([name, p]) => [p, name]);
  while (queue.length) {
    const [p, name] = queue.shift()!;
    if (owner.has(p)) continue;
    owner.set(p, name);
    for (const r of refs(dir, p, classes)) if (!owner.has(r)) queue.push([r, name]);
  }
  return owner;
}

function classNames(dir: string, rel: string): string {
  const file = join(dir, rel);
  if (!rel.endsWith(".gd") || !existsSync(file)) return "";
  return [...readFileSync(file, "utf8").matchAll(/^class_name\s+(\w+)/gm)].map((m) => m[1]).join(",");
}

export function classify(d: GameDiff, oldDir: string, newDir: string): Classification {
  const reasons: string[] = [];
  const res = (rel: string) => `res://${rel}`;
  const touched = [...d.changed, ...d.added, ...d.removed];
  if (touched.length === 0) return { path: "none", reasons, files: [], undoFiles: [] };
  for (const f of touched) if (RESTART_FILES[f]) reasons.push(RESTART_FILES[f]!);
  const closures = [autoloadClosure(oldDir), autoloadClosure(newDir)];
  const flagged = new Set<string>();
  for (const f of touched) {
    const r = res(resourceOf(f, existsSync(join(newDir, f)) ? newDir : oldDir));
    for (const c of closures) {
      const name = c.get(r);
      if (name && !flagged.has(r)) {
        flagged.add(r);
        reasons.push(`autoload ${name} (${r.slice(6)})`);
      }
    }
    if (classNames(oldDir, f) !== classNames(newDir, f)) reasons.push(`class_name in ${f}`);
  }
  // Only the resources go in the patch: a changed x.png.import means x.png.
  const files = new Set<string>();
  const undo = new Set<string>();
  for (const f of [...d.changed, ...d.added]) {
    if (RESTART_FILES[f]) continue;
    const r = resourceOf(f, newDir);
    files.add(res(r));
    if (existsSync(join(oldDir, r)) && !d.added.includes(r)) undo.add(res(r));
  }
  // Removed files alone change nothing a player runs (nothing loads them any more).
  return {
    path: reasons.length ? "restart" : files.size > 0 ? "live" : "none",
    reasons,
    files: [...files].sort(),
    undoFiles: [...undo].sort(),
  };
}
