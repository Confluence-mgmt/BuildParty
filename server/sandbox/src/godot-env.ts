/**
 * T-26b: what a Godot process that runs party code may see.
 *
 * Party games are written by AI workers from friends' chat and call-out text,
 * so anything Godot runs for a party (the game server, an import, a web or
 * .pck export) must not see the app's secrets (ANTHROPIC_API_KEY, the ticket
 * key, Cloudflare and R2 keys, ...). Node's spawn inherits the whole
 * process.env unless told otherwise, so every Godot spawn takes its env from
 * `godotEnv()`: PATH, a private HOME and XDG_* folders, the export templates
 * (linked in), and only the BP_GAME_* values the game needs. A test
 * (server/gamehost/tests/godot-env.test.ts) fails on any Godot spawn that
 * passes process.env or no env at all.
 *
 * Imports and exports are editor runs: `@tool` scripts and enabled editor
 * plugins execute there, with the editor's full powers (files, OS.execute).
 * `checkPartyProject()` refuses a party game that has either, before Godot
 * opens it.
 */
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, relative, sep } from "node:path";
import { issueText, MODEL_FILE, MODEL_PART, worldModels, type ModelIssue, type WorldModelOptions } from "./world-models.ts";

/** Names a caller may pass that still look like secrets: only the world's own derived key. */
const SECRETISH = /(KEY|SECRET|TOKEN|PASSW|CREDENTIAL|DSN|COOKIE|AUTH)/;
const ALLOWED_SECRETISH = new Set(["BP_WORLD_KEY", "BP_GAME_TOKEN"]);
/** Host settings a game may read (BP_GAME_*), forwarded with `forwardGameVars`. */
const GAME_VAR = /^BP_GAME_[A-Z0-9_]+$/;
const NAME = /^[A-Z][A-Z0-9_]*$/;

export interface GodotEnvOptions {
  /** HOME for the run; default: a new temp folder (removed by dispose()). */
  home?: string;
  /** XDG_DATA_HOME (Godot's user:// lives under it): default `<home>/.local/share`. */
  dataHome?: string;
  /** Link the host's export templates in (web and .pck exports). Default true. */
  templates?: boolean;
  /** Where to make the temp HOME (tests). */
  tmpRoot?: string;
  /** The host env to read PATH and the templates' location from (tests). */
  hostEnv?: NodeJS.ProcessEnv;
  /** Also pass the host's BP_GAME_* settings (the game server: settings a game reads). Never secret-looking ones. */
  forwardGameVars?: boolean;
}

export interface GodotEnv {
  env: Record<string, string>;
  home: string;
  /** Removes the temp HOME when godotEnv made it. */
  dispose(): void;
}

/** Where this machine's Godot export templates are (the CI and image install them there). */
export function hostTemplatesDir(hostEnv: NodeJS.ProcessEnv = process.env): string {
  return join(hostEnv.XDG_DATA_HOME || join(homedir(), ".local/share"), "godot/export_templates");
}

/**
 * The whole environment for one Godot run that may execute party code. Only
 * PATH comes from the host. `extra` is for values the game needs (BP_GAME_*,
 * the world's derived BP_WORLD_KEY, test switches); a name that looks like a
 * secret is refused, so an app key cannot be passed by mistake.
 */
export function godotEnv(extra: Record<string, string | undefined> = {}, opts: GodotEnvOptions = {}): GodotEnv {
  const hostEnv = opts.hostEnv ?? process.env;
  for (const name of Object.keys(extra)) {
    if (!NAME.test(name)) throw new Error(`godotEnv: bad variable name ${JSON.stringify(name)}`);
    if (SECRETISH.test(name) && !ALLOWED_SECRETISH.has(name)) throw new Error(`godotEnv: ${name} looks like a secret; party game processes never get secrets`);
  }
  const made = !opts.home;
  const home = opts.home ?? mkdtempSync(join(opts.tmpRoot ?? tmpdir(), "bp-godot-home-"));
  const dataHome = opts.dataHome ?? join(home, ".local/share");
  const env: Record<string, string> = {
    PATH: hostEnv.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    XDG_DATA_HOME: dataHome,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_STATE_HOME: join(home, ".local/state"),
    XDG_RUNTIME_DIR: join(home, ".run"),
    TMPDIR: join(home, "tmp"),
  };
  for (const dir of [dataHome, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.XDG_STATE_HOME, env.XDG_RUNTIME_DIR, env.TMPDIR]) mkdirSync(dir!, { recursive: true, mode: 0o700 });
  if (opts.templates !== false) {
    const host = hostTemplatesDir(hostEnv);
    const link = join(dataHome, "godot/export_templates");
    if (existsSync(host) && !lstatSync(link, { throwIfNoEntry: false }) && host !== link) {
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(host, link);
    }
  }
  if (opts.forwardGameVars) {
    for (const [k, v] of Object.entries(hostEnv)) if (v !== undefined && GAME_VAR.test(k) && !SECRETISH.test(k)) env[k] = v;
  }
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) env[k] = v;
  return {
    env,
    home,
    dispose: () => {
      if (made) rmSync(home, { recursive: true, force: true });
    },
  };
}

// --- editor code in party games ------------------------------------------------

/**
 * Paths whose editor code is vetted. GUT (addons/gut) is ours, pinned and
 * copied in only for the harness's own sandboxed test runs (COPY_ONLY, never
 * merged into a party game), so it is allowed only with `testRun`.
 */
export const VETTED_TEST_ADDONS = ["addons/gut/"];

export type PartyProjectCheck = { ok: true } | { ok: false; reason: string; files: string[]; models?: ModelIssue[] };

/** Options of checkPartyProject. */
export interface PartyProjectOptions extends WorldModelOptions {
  /** The harness's own sandboxed test runs (vetted test addons allowed). */
  testRun?: boolean;
}

/**
 * Files a party game may not have at all: binary scenes and resources (they
 * can carry a built-in @tool script, compressed), compiled GDScript and its
 * remaps, native extensions, and project settings Godot reads besides
 * project.godot. Party games are text: workers write .gd, .tscn and .tres.
 * T-26f: 3D models (.glb, .gltf and their .bin files) are allowed one by one,
 * by world-models.ts (licence report, then a pre-check of the bytes).
 */
const REFUSED_EXT = new Set([".scn", ".res", ".gdc", ".remap", ".gdextension"]);
const REFUSED_ROOT = new Set(["override.cfg", "project.binary", "default_bus_layout.tres"]);
/**
 * Review round 2: an allowlist, since Godot loads many more formats (binary
 * resources under .theme, .material, ...; .escn scenes the importer
 * instances). A party game holds only these; a file with no extension is
 * fine (Godot cannot load it).
 */
export const ALLOWED_EXT = new Set([
  ".gd", ".tscn", ".tres", ".uid", ".import", ".godot", ".cfg", ".gdshader", ".gdshaderinc",
  ".png", ".jpg", ".jpeg", ".webp", ".svg", ".bmp", ".tga",
  ".wav", ".ogg", ".mp3",
  ".ttf", ".otf", ".woff", ".woff2",
  ".json", ".txt", ".md", ".csv",
  ".sh", ".py", ".ps1", ".gitignore", ".gitattributes", ".gdignore", ".keep",
]);
/** The project.godot settings that may name a resource: anything else could be loaded (and its script run) at editor start. */
const RESOURCE_KEYS = /^\s*(run\/main_scene|config\/icon)\s*=/;
/**
 * T-26f: Godot's config reader skips whitespace, newlines included, while it
 * reads a key, so `materials/ext` + newline + `ract=1` is one key, and so is
 * `materials/ext ract=1`. Godot itself always writes `key=value` on one line,
 * with no space inside an unquoted key; a value may go on over
 * several lines (`metadata={` ... `}`). True when a config file has a line,
 * outside such a value, that is not blank, a comment, a section or
 * `key=value`.
 */
export function splitConfigKeys(text: string): boolean {
  let depth = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (depth > 0) {
      depth = Math.max(0, depth + configNesting(line));
      continue;
    }
    if (!line || line.startsWith(";") || line.startsWith("[")) continue;
    // A key is quoted or has no character up to a space in it: Godot's reader drops those (tabs and
    // control characters too), so `materials/ext ract=1` is `materials/extract` (review round 5).
    if (!/^(?:"(?:[^"\\]|\\.)*"|[^"=\x00-\x20]+)[ \t]*=/.test(line)) return true;
    depth = Math.max(0, configNesting(line));
  }
  return false;
}

/** Open { [ ( minus closed ones in a config line, strings left out. */
const configNesting = (l: string) => l.replace(/"(?:[^"\\]|\\.)*"/g, "").split("").reduce((n, c) => n + ("{[(".includes(c) ? 1 : "}])".includes(c) ? -1 : 0), 0);

/**
 * An .import file that can run a script or write files at import time: any
 * mention of "script" except Godot's own empty defaults for a scene import
 * (T-26f: every glTF .import has them), non-empty `_subresources` (per-mesh
 * and per-material "save to file" paths), material extraction, a quoted key
 * or a key written twice.
 */
export function importRunsCode(text: string): boolean {
  const seen = new Set<string>();
  let section = "";
  /** Open { and [ of a value that goes on over several lines (Godot writes `metadata={` ... `}`). */
  let depth = 0;
  const nesting = configNesting;
  if (splitConfigKeys(text)) return true;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (depth > 0) {
      // Inside a value: still no code or file paths a scene import would act on.
      if (/script|save_to_file|extract/i.test(line)) return true;
      depth = Math.max(0, depth + nesting(line));
      continue;
    }
    if (!line || line.startsWith(";")) continue;
    if (line.startsWith("[")) {
      section = line;
      continue;
    }
    // Godot never writes a quoted key or the same key twice; its reader takes both (the last value wins).
    if (line.startsWith('"')) return true;
    const key = `${section}${line.split("=")[0]!.trim()}`;
    if (/save_to_file/i.test(line)) return true;
    if (seen.has(key)) return true;
    seen.add(key);
    depth = Math.max(0, nesting(line));
    if (/^materials\/extract\s*=/.test(line) && !/^materials\/extract\s*=\s*0$/.test(line)) return true;
    if (/script/i.test(line) && !/^import_script\/path\s*=\s*""$/.test(line) && !/^nodes\/root_script\s*=\s*null$/.test(line)) return true;
    if (/^_subresources\s*=/.test(line) && !/^_subresources\s*=\s*\{\s*\}$/.test(line)) return true;
    if (/^materials\/extract_path\s*=/.test(line) && !/^materials\/extract_path\s*=\s*""$/.test(line)) return true;
  }
  return false;
}

/** `@tool`, also as `@ tool`: in a .gd file anywhere (a comment too: refusing is the safe side). */
const TOOL = /@\s*tool\b/;

interface Entry {
  rel: string;
  link: boolean;
}

/** Every file and symlink under root, except Godot's own generated .godot/ and the game repo's git metadata (.git, a folder or a worktree's pointer file) at the root. */
function walk(root: string, dir = root, out: Entry[] = []): Entry[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    const rel = relative(root, p).split(sep).join("/");
    if (ent.isSymbolicLink()) out.push({ rel, link: true });
    else if (ent.isDirectory()) {
      if (dir === root && (ent.name === ".godot" || ent.name === ".git")) continue;
      walk(root, p, out);
    } else if (ent.isFile() && !(dir === root && ent.name === ".git")) out.push({ rel, link: false });
  }
  return out;
}

/** res:// (or uid://) inside the game: not .godot/ or .git/, no "..". */
function safeResPath(p: string): boolean {
  if (p.startsWith("uid://")) return true;
  if (!p.startsWith("res://")) return false;
  const rest = p.slice("res://".length);
  return !rest.split("/").includes("..") && !/^\.(godot|git)(\/|$)/i.test(rest);
}

/** A Godot binary resource (RSRC, or RSCC compressed), whatever its extension. */
function binaryResource(file: string): boolean {
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(4);
    const n = readSync(fd, b, 0, 4, 0);
    return n === 4 && (b.equals(Buffer.from("RSRC")) || b.equals(Buffer.from("RSCC")));
  } finally {
    closeSync(fd);
  }
}

/** Text resource strings after Godot's escapes (\u0040 is "@"): what the loader will see. */
function unescapeResource(text: string): string {
  return text
    .replace(/\\U([0-9a-fA-F]{6})/g, (_m, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
}

const EMPTY_PLUGINS = /\[editor_plugins\]\s*enabled\s*=\s*PackedStringArray\(\s*\)/g;

/**
 * The editor plugins a project.godot may turn on: any mention of
 * editor_plugins (a section, the `editor_plugins/enabled` key before any
 * section, a list over several lines, a second section) or of a plugin.cfg,
 * other than Godot's own empty `[editor_plugins] enabled=PackedStringArray()`.
 * Returns what it found, for the message.
 */
export function enabledEditorPlugins(projectGodot: string): string[] {
  const text = projectGodot
    .split("\n")
    .filter((l) => !/^\s*;/.test(l))
    .join("\n")
    .replace(EMPTY_PLUGINS, "");
  if (!/editor_plugins|plugin\.cfg/i.test(text)) return [];
  const named = [...text.matchAll(/"([^"]*plugin\.cfg)"/gi)].map((m) => m[1]!);
  return named.length ? [...new Set(named)] : ["editor_plugins setting"];
}

/**
 * Refuses a party game that would run its own code inside the Godot editor
 * (every import and export is an editor run): enabled editor plugins, `@tool`
 * scripts (files, or built-in scripts in text scenes and resources, escapes
 * decoded), native GDExtensions, binary scenes and resources, compiled
 * scripts, override.cfg or project.binary, and symlinks (Godot follows them
 * out of the folder). Extensions are matched without case (Godot loads
 * `evil.GD`). The reason is in plain words, for the buddy to pass on.
 */
export function checkPartyProject(dir: string, opts: PartyProjectOptions = {}): PartyProjectCheck {
  if (!existsSync(join(dir, "project.godot"))) return { ok: false, reason: "not a Godot project (no project.godot)", files: [] };
  const problems: string[] = [];
  const files: string[] = [];
  const plugins = enabledEditorPlugins(readFileSync(join(dir, "project.godot"), "utf8"));
  if (plugins.length) {
    problems.push(`project.godot turns on editor plugins (${plugins.join(", ")})`);
    files.push("project.godot");
  }
  const vetted = (f: string) => !!opts.testRun && VETTED_TEST_ADDONS.some((p) => f.startsWith(p));
  const tools: string[] = [];
  const natives: string[] = [];
  const banned: string[] = [];
  const links: string[] = [];
  const paths: string[] = [];
  /** T-26f: model files, allowed or refused one by one after the walk. */
  const modelFiles: string[] = [];
  const all: string[] = [];
  // A party-written .godot/extension_list.cfg loads native code at startup; a script under .godot/ (the
  // running world can write there, and web exports copy it) could be autoloaded.
  if (existsSync(join(dir, ".godot", "extension_list.cfg"))) natives.push(".godot/extension_list.cfg");
  if (existsSync(join(dir, ".godot"))) {
    for (const { rel } of walk(join(dir, ".godot"))) if (/\.(gd|tscn|tres|escn)$/i.test(rel)) banned.push(`.godot/${rel}`);
  }
  // Git metadata is never loaded by Godot (hidden folder, res:// refs into it are refused above), but no scripts or scenes may hide there either.
  if (existsSync(join(dir, ".git")) && lstatSync(join(dir, ".git")).isDirectory()) {
    for (const { rel } of walk(join(dir, ".git"))) if (/\.(gd|tscn|tres|escn)$/i.test(rel)) banned.push(`.git/${rel}`);
  }
  // T-26f: project.godot keys as Godot reads them (no key split over lines); the project data folder stays .godot/
  // (use_hidden_project_data_directory=false moves imports and extension_list.cfg to godot/).
  const projectText = readFileSync(join(dir, "project.godot"), "utf8");
  if (splitConfigKeys(projectText)) problems.push("project.godot has a setting split over several lines; write each setting as key=value on one line");
  if (/use_hidden_project_data_directory/i.test(projectText.replace(/\s+/g, ""))) problems.push("project.godot moves Godot's project data folder (use_hidden_project_data_directory); remove that setting");
  if (problems.length) files.push("project.godot");
  // Resource paths in project.godot: only the main scene, the icon and autoloads, all res:// inside the game.
  const project = projectText.split("\n");
  let section = "";
  for (const line of project) {
    if (/^\s*;/.test(line)) continue;
    const head = /^\s*\[([^\]]+)\]/.exec(line);
    if (head) {
      section = head[1]!.trim();
      // T-26f: import options for files without a .import (extraction, scripts) are not a party game's to set.
      if (section === "importer_defaults" && !problems.some((p) => p.includes("[importer_defaults]"))) {
        problems.push("project.godot sets import options ([importer_defaults]); remove that section");
        files.push("project.godot");
      }
      continue;
    }
    const refs = [...line.matchAll(/"\*?((?:res|uid|user):\/\/[^"]*|\/[^"]*)"/g)].map((m) => m[1]!);
    if (!refs.length) continue;
    const allowedKey = section === "autoload" || (section === "application" && RESOURCE_KEYS.test(line));
    if (!allowedKey || refs.some((r) => !safeResPath(r))) paths.push(`project.godot: ${line.trim().slice(0, 120)}`);
  }
  for (const { rel: f, link } of walk(dir)) {
    if (!link) all.push(f);
    if (vetted(f)) continue;
    if (link) {
      links.push(f);
      continue;
    }
    const lower = f.toLowerCase();
    const base = lower.split("/").pop()!;
    const ext = base.startsWith(".") && !base.slice(1).includes(".") ? base : extname(lower);
    if (base === "extension_list.cfg") natives.push(f);
    else if (MODEL_FILE.test(f) || MODEL_PART.test(f)) {
      if (binaryResource(join(dir, f))) banned.push(f);
      else modelFiles.push(f);
    } else if (ext === ".gdextension") natives.push(f);
    else if (REFUSED_EXT.has(ext) || (!f.includes("/") && REFUSED_ROOT.has(lower)) || (ext && !ALLOWED_EXT.has(ext)) || binaryResource(join(dir, f))) banned.push(f);
    else if (ext === ".gd") {
      if (TOOL.test(readFileSync(join(dir, f), "utf8"))) tools.push(f);
    } else if (ext === ".tscn" || ext === ".tres") {
      const text = unescapeResource(readFileSync(join(dir, f), "utf8"));
      if (TOOL.test(text)) tools.push(f);
      for (const m of text.matchAll(/\bpath\s*=\s*"([^"]*)"/g)) if (!safeResPath(m[1]!)) paths.push(`${f}: ${m[1]}`);
    } else if (ext === ".import") {
      // An import can name a post-import script (it runs in the editor).
      if (importRunsCode(readFileSync(join(dir, f), "utf8"))) banned.push(f);
    }
  }
  const list = (xs: string[]) => xs.slice(0, 5).join(", ") + (xs.length > 5 ? `, and ${xs.length - 5} more` : "");
  if (tools.length) problems.push(`${tools.length === 1 ? "a script runs" : "scripts run"} inside the editor with @tool (${list(tools)})`);
  if (natives.length) problems.push(`it loads native code (${list(natives)})`);
  if (banned.length) problems.push(`it has files party games may not use: binary scenes or resources, compiled scripts or extra settings (${list(banned)}); save scenes and resources as .tscn and .tres`);
  if (links.length) problems.push(`it has symlinks (${list(links)})`);
  if (paths.length) problems.push(`it loads resources from places a party game may not use (${list(paths)}); only the main scene, the icon and autoloads may be set in project.godot, and every path must be res:// inside the game`);
  files.push(...tools, ...natives, ...banned, ...links, ...paths.map((p) => p.split(":")[0]!));
  // T-26f: each model only when its licence fits the world and its bytes pass the pre-check.
  const models = modelFiles.length ? worldModels(dir, all, opts).issues.filter((i) => modelFiles.includes(i.file)) : [];
  files.push(...models.map((i) => i.file));
  if (!problems.length && !models.length) return { ok: true };
  const editor = problems.length ? `Party games may not run code inside the Godot editor, and this one could: ${problems.join("; ")}. Remove the @tool line, the [editor_plugins] entry or those files and try again.` : "";
  const modelText = models.length ? `${models.length === 1 ? "A 3D model" : `${models.length} 3D model files`} can't go into the world: ${models.map(issueText).join(" ")}` : "";
  return {
    ok: false,
    files,
    reason: [editor, modelText].filter(Boolean).join(" "),
    ...(models.length ? { models } : {}),
  };
}

/** Throws with checkPartyProject's reason (for paths that are not a gate). */
export function assertPartyProject(dir: string, opts: PartyProjectOptions = {}): void {
  const r = checkPartyProject(dir, opts);
  if (!r.ok) throw new Error(r.reason);
}
