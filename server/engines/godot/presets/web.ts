/**
 * T-26d: the server's own Web export preset. A party's export_presets.cfg is
 * party input (agents write it, a remix copies another party's), and Godot
 * acts on it with the server's rights during an export:
 *
 * - `custom_template/release|debug` names a zip that Godot unpacks into the
 *   export folder with no `..` check (zip slip: any file the server can write),
 * - `html/custom_html_shell` and `html/head_include` copy any readable server
 *   file into the published index.html,
 * - the PWA icon paths read files the same way.
 *
 * So every web export overwrites export_presets.cfg in its scratch copy with
 * `serverWebPreset()`: Web, release, stock templates, stock shell, no head
 * include, PWA off. Only the party's include and exclude filters carry over,
 * after `filterProblem()` (res:// globs inside the game; `.buildparty/` is
 * always excluded: private chat and recipes never ship in a build).
 * `partyPresetProblem()` refuses a party preset that tries any of the above,
 * so the buddy can say why instead of the build quietly differing.
 */
import { lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The preset name every BuildParty web export uses. */
export const WEB_PRESET = "Web";

/** Never in a build, whatever the party's filters say. */
export const ALWAYS_EXCLUDED = [".buildparty/*", "addons/gut/*", "addons/buildparty_ci/*", "addons/bp_kit/ci_driver.gd"];

/** Preset options a party may not set to anything but empty or false: each makes Godot read or write files outside the game. */
const FORBIDDEN = [/^custom_template\//, /^html\/custom_html_shell$/, /^html\/head_include$/, /^progressive_web_app\/(enabled|offline_page|icon_)/];

export interface PartyFilters {
  include: string[];
  exclude: string[];
}

/** One glob of an include or exclude filter: a relative res:// path pattern inside the game. */
export function filterProblem(pattern: string): string | undefined {
  const p = pattern.trim();
  if (p === "") return undefined;
  if (p.length > 200) return `filter pattern too long: ${p.slice(0, 40)}…`;
  if (!/^[A-Za-z0-9_*?.\[\]][A-Za-z0-9_*?.\/\- \[\]]*$/.test(p)) return `filter pattern ${JSON.stringify(p)} must be a path inside the game (letters, digits, _ - . / * ?)`;
  if (p.split("/").some((s) => s === ".." || s === ".")) return `filter pattern ${JSON.stringify(p)} leaves the game folder`;
  return undefined;
}

/** A Godot ConfigFile string value, unquoted and unescaped (the way Godot reads it), or the raw token for other types. */
function value(raw: string): string {
  const v = raw.trim();
  if (!v.startsWith('"')) return v;
  try {
    return JSON.parse(v) as string;
  } catch {
    return v.slice(1, -1);
  }
}

interface Section {
  name: string;
  keys: Map<string, string>;
  /** Every key = value line in order, repeats included (a refused value hidden behind a later empty one still counts). */
  entries: [string, string][];
}

/** export_presets.cfg as sections of key -> value. Keys may be quoted in ConfigFile syntax; both spellings count. */
/** A preset file is a few KB; a bigger one is refused before parsing (party input on the server's thread). */
export const MAX_PRESET_BYTES = 64 * 1024;

function parse(text: string): Section[] {
  const out: Section[] = [];
  let cur: Section | undefined;
  let pending: { key: string; val: string; scan: Scan } | undefined;
  const flush = () => {
    if (pending && cur) {
      cur.keys.set(pending.key, value(pending.val));
      cur.entries.push([pending.key, value(pending.val)]);
    }
    pending = undefined;
  };
  for (const line of text.split(/\r?\n/)) {
    if (pending) {
      // A value over several lines (a multi-line string or array): keep reading until it closes.
      pending.val += `\n${line}`;
      if (pending.scan.feed(`\n${line}`)) flush();
      continue;
    }
    const t = line.trim();
    if (t === "" || t.startsWith(";")) continue;
    const sec = /^\[(.+)\]$/.exec(t);
    if (sec) {
      cur = { name: sec[1]!.trim(), keys: new Map(), entries: [] };
      out.push(cur);
      continue;
    }
    // No backtracking regex on party input: a quoted key, else everything before the first "=".
    const kv = splitKeyValue(t);
    if (!kv) continue;
    if (!cur) {
      cur = { name: "", keys: new Map(), entries: [] };
      out.push(cur);
    }
    const key = value(kv[1]!.trim());
    pending = { key, val: kv[2]!, scan: new Scan() };
    if (pending.scan.feed(kv[2]!)) flush();
  }
  flush();
  return out;
}

/** [whole, key, rest] of a `key = value` line, or undefined (linear: no regex backtracking). */
function splitKeyValue(t: string): [string, string, string] | undefined {
  if (t.startsWith('"')) {
    let i = 1;
    for (; i < t.length; i++) {
      if (t[i] === "\\") i++;
      else if (t[i] === '"') break;
    }
    const eq = t.indexOf("=", i + 1);
    if (i >= t.length || eq < 0 || t.slice(i + 1, eq).trim() !== "") return undefined;
    return [t, t.slice(0, i + 1), t.slice(eq + 1)];
  }
  const eq = t.indexOf("=");
  if (eq <= 0) return undefined;
  // Godot's ConfigFile ignores whitespace inside an unquoted key ("custom_template /release").
  return [t, t.slice(0, eq).replace(/\s+/g, ""), t.slice(eq + 1)];
}

/** Quote and bracket state of a value read line by line (each character scanned once). */
class Scan {
  private q = false;
  private esc = false;
  private depth = 0;
  /** Feeds more of the value; true once it is closed. */
  feed(chunk: string): boolean {
    for (const c of chunk) {
      if (this.q) {
        if (this.esc) this.esc = false;
        else if (c === "\\") this.esc = true;
        else if (c === '"') this.q = false;
      } else if (c === '"') this.q = true;
      else if (c === "(" || c === "[" || c === "{") this.depth++;
      else if (c === ")" || c === "]" || c === "}") this.depth--;
    }
    return !this.q && this.depth <= 0;
  }
}

const empty = (v: string) => v === "" || v === "false" || v === "0";

/**
 * Why a party's export_presets.cfg is refused, or undefined. Any preset (not
 * only the Web one: the file is the party's either way) that sets a custom
 * template, a custom HTML shell, a head include, a PWA option or an export path
 * outside the game is refused, and so is a filter pattern that leaves the game.
 */
export function partyPresetProblem(text: string): string | undefined {
  if (Buffer.byteLength(text) > MAX_PRESET_BYTES) return `export_presets.cfg is too big (over ${MAX_PRESET_BYTES / 1024} KB)`;
  for (const s of parse(text)) {
    for (const [k, v] of s.entries) {
      if (k === "export_path") {
        if (v !== "" && (v.startsWith("/") || v.includes(":") || v.split(/[\\/]/).includes(".."))) return `export_presets.cfg: export_path must stay inside the game (${JSON.stringify(v).slice(0, 80)})`;
        continue;
      }
      if (FORBIDDEN.some((re) => re.test(k)) && !empty(v)) return `export_presets.cfg: ${k} is set by the server, not the game (custom templates, HTML shells, head includes and PWA files are not allowed)`;
      if (k === "include_filter" || k === "exclude_filter") {
        for (const p of v.split(",")) {
          const bad = filterProblem(p);
          if (bad) return `export_presets.cfg: ${bad}`;
        }
      }
    }
  }
  return undefined;
}

/** The party's include and exclude filters from its Web preset (the first preset named Web, else the first preset). */
export function partyFilters(text: string): PartyFilters {
  if (Buffer.byteLength(text) > MAX_PRESET_BYTES) return { include: [], exclude: [] };
  const sections = parse(text).filter((s) => /^preset\.\d+$/.test(s.name));
  const web = sections.find((s) => s.keys.get("name") === WEB_PRESET) ?? sections[0];
  const split = (v: string | undefined) => (v ?? "").split(",").map((p) => p.trim()).filter((p) => p !== "" && filterProblem(p) === undefined);
  return { include: split(web?.keys.get("include_filter")), exclude: split(web?.keys.get("exclude_filter")) };
}

const q = (s: string) => JSON.stringify(s);

/** The whole export_presets.cfg the server exports with. */
export function serverWebPreset(filters: PartyFilters = { include: [], exclude: [] }): string {
  const include = filters.include.filter((p) => filterProblem(p) === undefined);
  const exclude = [...new Set([...filters.exclude.filter((p) => filterProblem(p) === undefined), ...ALWAYS_EXCLUDED])];
  return [
    "; Written by the BuildParty server (T-26d) for this export. The game's own export_presets.cfg is not used.",
    "[preset.0]",
    "",
    `name=${q(WEB_PRESET)}`,
    'platform="Web"',
    "runnable=true",
    "dedicated_server=false",
    'custom_features=""',
    'export_filter="all_resources"',
    `include_filter=${q(include.join(", "))}`,
    `exclude_filter=${q(exclude.join(", "))}`,
    'export_path=""',
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    "encrypt_pck=false",
    "encrypt_directory=false",
    "",
    "[preset.0.options]",
    "",
    'custom_template/debug=""',
    'custom_template/release=""',
    "variant/extensions_support=false",
    "variant/thread_support=false",
    "vram_texture_compression/for_desktop=true",
    "vram_texture_compression/for_mobile=false",
    "html/export_icon=true",
    'html/custom_html_shell=""',
    'html/head_include=""',
    "html/canvas_resize_policy=2",
    "html/focus_canvas_on_start=true",
    "html/experimental_virtual_keyboard=false",
    "progressive_web_app/enabled=false",
    "",
  ].join("\n");
}

/**
 * Checks the party's export_presets.cfg in `dir` (a scratch copy) and
 * replaces it with the server's preset. Returns the reason when the party's
 * preset is refused (the file is left as it was: the caller must not export).
 */
export function applyServerWebPreset(dir: string): { ok: true } | { ok: false; reason: string } {
  const file = join(dir, "export_presets.cfg");
  let party = "";
  try {
    // Never follow a link: the copy's file is replaced, not written through.
    if (lstatSync(file).isSymbolicLink()) return { ok: false, reason: "export_presets.cfg must be a file, not a link" };
    party = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const bad = partyPresetProblem(party);
  if (bad) return { ok: false, reason: bad };
  rmSync(file, { force: true });
  writeFileSync(file, serverWebPreset(partyFilters(party)), { flag: "wx" });
  return { ok: true };
}
