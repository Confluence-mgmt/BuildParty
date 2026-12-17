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
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, relative, sep } from "node:path";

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

export type PartyProjectCheck = { ok: true } | { ok: false; reason: string; files: string[] };

/**
 * Files a party game may not have at all: binary scenes and resources (they
 * can carry a built-in @tool script, compressed), compiled GDScript and its
 * remaps, native extensions, and project settings Godot reads besides
 * project.godot. Party games are text: workers write .gd, .tscn and .tres.
 */
const REFUSED_EXT = new Set([".scn", ".res", ".gdc", ".remap", ".gdextension"]);
const REFUSED_ROOT = new Set(["override.cfg", "project.binary"]);
/** `@tool`, also as `@ tool`: in a .gd file anywhere (a comment too: refusing is the safe side). */
const TOOL = /@\s*tool\b/;

interface Entry {
  rel: string;
  link: boolean;
}

/** Every file and symlink under root, except Godot's own generated .godot/ at the root. */
function walk(root: string, dir = root, out: Entry[] = []): Entry[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    const rel = relative(root, p).split(sep).join("/");
    if (ent.isSymbolicLink()) out.push({ rel, link: true });
    else if (ent.isDirectory()) {
      if (dir === root && ent.name === ".godot") continue;
      walk(root, p, out);
    } else if (ent.isFile()) out.push({ rel, link: false });
  }
  return out;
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
export function checkPartyProject(dir: string, opts: { testRun?: boolean } = {}): PartyProjectCheck {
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
  // A party-written .godot/extension_list.cfg loads native code at startup.
  if (existsSync(join(dir, ".godot", "extension_list.cfg"))) natives.push(".godot/extension_list.cfg");
  for (const { rel: f, link } of walk(dir)) {
    if (vetted(f)) continue;
    if (link) {
      links.push(f);
      continue;
    }
    const lower = f.toLowerCase();
    const ext = extname(lower);
    if (ext === ".gdextension") natives.push(f);
    else if (REFUSED_EXT.has(ext) || (!f.includes("/") && REFUSED_ROOT.has(lower))) banned.push(f);
    else if (ext === ".gd") {
      if (TOOL.test(readFileSync(join(dir, f), "utf8"))) tools.push(f);
    } else if (ext === ".tscn" || ext === ".tres") {
      if (TOOL.test(unescapeResource(readFileSync(join(dir, f), "utf8")))) tools.push(f);
    }
  }
  const list = (xs: string[]) => xs.slice(0, 5).join(", ") + (xs.length > 5 ? `, and ${xs.length - 5} more` : "");
  if (tools.length) problems.push(`${tools.length === 1 ? "a script runs" : "scripts run"} inside the editor with @tool (${list(tools)})`);
  if (natives.length) problems.push(`it loads native code (${list(natives)})`);
  if (banned.length) problems.push(`it has files party games may not use: binary scenes or resources, compiled scripts or extra settings (${list(banned)}); save scenes and resources as .tscn and .tres`);
  if (links.length) problems.push(`it has symlinks (${list(links)})`);
  files.push(...tools, ...natives, ...banned, ...links);
  if (!problems.length) return { ok: true };
  return {
    ok: false,
    files,
    reason: `Party games may not run code inside the Godot editor, and this one could: ${problems.join("; ")}. Remove the @tool line, the [editor_plugins] entry or those files and try again.`,
  };
}

/** Throws with checkPartyProject's reason (for paths that are not a gate). */
export function assertPartyProject(dir: string, opts: { testRun?: boolean } = {}): void {
  const r = checkPartyProject(dir, opts);
  if (!r.ok) throw new Error(r.reason);
}
