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
import { dirname, join, relative, sep } from "node:path";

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

const SKIP_DIRS = new Set([".godot", ".git", ".buildparty", "node_modules"]);
const TOOL = /(^|[\s;])@tool\b/m;

function walk(root: string, dir = root, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (dir === root && SKIP_DIRS.has(ent.name)) continue;
      walk(root, p, out);
    } else if (ent.isFile()) out.push(relative(root, p).split(sep).join("/"));
  }
  return out;
}

/** GDScript text with # comments removed (a "# @tool" note is not an annotation). */
function codeOf(text: string): string {
  return text
    .split("\n")
    .map((l) => l.replace(/#.*$/, ""))
    .join("\n");
}

/** The [editor_plugins] enabled list of a project.godot, if any is set. */
export function enabledEditorPlugins(projectGodot: string): string[] {
  const section = /^\[editor_plugins\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(projectGodot);
  if (!section) return [];
  const enabled = /^\s*enabled\s*=\s*(.*)$/m.exec(section[1]!);
  if (!enabled) return [];
  return [...enabled[1]!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!).filter(Boolean);
}

/**
 * Refuses a party game that would run its own code inside the Godot editor
 * (every import and export is an editor run): enabled editor plugins, `@tool`
 * scripts (files or built-in scripts in scenes and resources), and native
 * GDExtensions. The reason is in plain words, for the buddy to pass on.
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
  for (const f of walk(dir)) {
    if (vetted(f)) continue;
    if (f.endsWith(".gdextension")) natives.push(f);
    else if (/\.(gd|tscn|tres)$/.test(f)) {
      const text = readFileSync(join(dir, f), "utf8");
      // In scenes and resources a built-in script's source is a quoted string: any @tool there counts.
      if (f.endsWith(".gd") ? TOOL.test(codeOf(text)) : /@tool\b/.test(text)) tools.push(f);
    } else if (/\.(scn|res)$/.test(f)) {
      if (readFileSync(join(dir, f)).includes("@tool")) tools.push(f);
    }
  }
  if (tools.length) problems.push(`${tools.length === 1 ? "a script runs" : "scripts run"} inside the editor with @tool (${tools.slice(0, 5).join(", ")})`);
  if (natives.length) problems.push(`it loads native code (${natives.slice(0, 5).join(", ")})`);
  files.push(...tools, ...natives);
  if (!problems.length) return { ok: true };
  return {
    ok: false,
    files,
    reason: `Party games may not run code inside the Godot editor, and this one would: ${problems.join("; ")}. Remove the @tool line or the [editor_plugins] entry and try again.`,
  };
}

/** Throws with checkPartyProject's reason (for paths that are not a gate). */
export function assertPartyProject(dir: string, opts: { testRun?: boolean } = {}): void {
  const r = checkPartyProject(dir, opts);
  if (!r.ok) throw new Error(r.reason);
}
