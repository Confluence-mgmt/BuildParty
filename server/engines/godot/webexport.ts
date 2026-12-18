/**
 * Godot Web export (moved here from server/app/src/webbuild.ts by T-34,
 * T-26d adds the server-owned preset and skips `.godot/`): `godot --export-release Web` on a copy of a game folder, swapped
 * into the output folder only when every file is there. The party server's
 * WebPlayBuilder (T-33) reaches it through the Godot adapter's export("web").
 *
 * The game's code is written by agents, and a headless export opens the
 * project in the editor, which runs `@tool` scripts and editor plugins. So the
 * export runs with a minimal environment (no server secrets) in its own user
 * and PID namespace, under `prlimit` caps when it exists, killed with
 * everything it started on timeout, and its log goes where the caller says.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { checkPartyProject, godotEnv } from "../../gamehost/src/godot-env.ts";
import { applyServerWebPreset, WEB_PRESET } from "./presets/web.ts";

/** Files a Web export must leave, else it failed. */
export const EXPORTED = ["index.html", "index.js", "index.wasm", "index.pck"];

/**
 * Only the folder's own `.git`, `build/` and `.godot/`, not any file or folder of that name deeper down.
 * T-26d: `.godot/` is the editor's cache (imported .scn/.res, uid_cache.bin, the class cache, export
 * credentials); a live world's folder has one written by the running game, so it never reaches the editor
 * run. Godot imports the copy afresh.
 */
const TOP_SKIP = [".git", "build", ".godot"];
const skipTop = (root: string) => (p: string) => {
  const rel = relative(root, p);
  return !TOP_SKIP.some((d) => rel === d || rel.startsWith(`${d}${sep}`));
};

const HAS_PRLIMIT = spawnSync("prlimit", ["--version"], { stdio: "ignore" }).status === 0;

/**
 * Its own user and PID namespace (`unshare`), so the game's code cannot see
 * the server's process (`/proc/<server pid>/environ` holds every secret) and
 * everything it starts dies with it. Probed once; where the host forbids user
 * namespaces the export still runs with the scrubbed environment, and the
 * server says so at the first export (PROGRESS: a blocker before going public).
 */
// setpriv drops every capability after the private /proc is mounted: without it the namespace's root could
// unmount that /proc and see the host's again (and the server's environ, same uid on the host).
const UNSHARE = ["unshare", "--user", "--map-root-user", "--pid", "--fork", "--mount-proc", "--", "setpriv", "--bounding-set=-all", "--inh-caps=-all", "--"];
let isolated: boolean | undefined;
/** Whether exports run in their own namespace on this host (probed on first use). */
export function exportIsolated(): boolean {
  return canIsolate();
}
const warned = new WeakSet<(l: string) => void>();
function canIsolate(log?: (l: string) => void): boolean {
  if (isolated === undefined) {
    const genv = godotEnv({}, { templates: false });
    try {
      isolated = spawnSync(UNSHARE[0]!, [...UNSHARE.slice(1), "true"], { stdio: "ignore", timeout: 10_000, env: genv.env }).status === 0;
    } finally {
      genv.dispose();
    }
  }
  if (!isolated && log && !warned.has(log)) {
    warned.add(log);
    log("WARNING: web exports run without a private PID namespace (unshare refused): game code can read the server's process");
  }
  return isolated;
}

/**
 * Exports `gameDir` (on a copy: the folder is a live git worktree) to the web
 * and swaps the result into `out` only when every file is there. Scratch
 * folders sit next to `out` (same file system, so the swap is two renames,
 * never a copy) with a leading dot, which /play does not serve.
 */
export async function exportWeb(godot: string, gameDir: string, out: string, timeoutMs: number, logFile: string, log?: (l: string) => void): Promise<{ ok: boolean; detail: string }> {
  const parent = dirname(out);
  mkdirSync(parent, { recursive: true });
  const name = basename(out);
  // Leftovers of an export that died mid-way.
  for (const f of readdirSync(parent)) if (f.startsWith(`.${name}.`)) rmSync(join(parent, f), { recursive: true, force: true });
  const scratch = mkdtempSync(join(parent, `.${name}.build-`));
  const src = join(scratch, "game");
  const dest = join(scratch, "web");
  try {
    cpSync(gameDir, src, { recursive: true, filter: skipTop(gameDir) });
    // T-26b: an editor run executes @tool scripts and editor plugins; refuse those before Godot opens the project.
    const check = checkPartyProject(src);
    if (!check.ok) {
      mkdirSync(dirname(logFile), { recursive: true });
      writeFileSync(logFile, `${check.reason}\n`);
      return { ok: false, detail: check.reason };
    }
    // T-26d: the party's export_presets.cfg is replaced by the server's (custom templates, HTML shells,
    // head includes and PWA files would read or write server files); only its include/exclude filters stay.
    const preset = applyServerWebPreset(src);
    if (!preset.ok) {
      mkdirSync(dirname(logFile), { recursive: true });
      writeFileSync(logFile, `${preset.reason}\n`);
      return { ok: false, detail: preset.reason };
    }
    mkdirSync(dest, { recursive: true });
    mkdirSync(join(scratch, "home"), { recursive: true });
    // No server secrets: only PATH from the host, its own home, the host's export templates linked in (T-26b godotEnv).
    const genv = godotEnv({ LANG: "C.UTF-8" }, { home: join(scratch, "home") });
    const args = ["--headless", "--path", src, "--export-release", WEB_PRESET, join(dest, "index.html")];
    // CPU seconds and file size caps (memory caps break Godot's large address-space reservations).
    const capped = HAS_PRLIMIT ? ["prlimit", "--cpu=900", `--fsize=${2 * 1024 ** 3}`, "--", godot, ...args] : [godot, ...args];
    const [cmd, ...argv] = canIsolate(log) ? [...UNSHARE, ...capped] : capped;
    let text = "";
    const code = await new Promise<number | null>((done) => {
      // Its own process group: a timeout kills Godot and anything it started (which could hold our pipes open).
      const child = spawn(cmd!, argv, { stdio: ["ignore", "pipe", "pipe"], env: genv.env, detached: true });
      const killAll = () => {
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          /* gone */
        }
      };
      child.stdout.on("data", (d) => (text = (text + d).slice(-200_000)));
      child.stderr.on("data", (d) => (text = (text + d).slice(-200_000)));
      let settled = false;
      const finish = (c: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        killAll();
        child.stdout.destroy();
        child.stderr.destroy();
        done(c);
      };
      const timer = setTimeout(() => {
        text += "\n(killed: the export took too long)";
        killAll();
        setTimeout(() => finish(null), 2_000);
      }, timeoutMs);
      // On exit, not close: a leftover child can keep the pipes open forever. Give the pipes a moment to drain.
      child.on("exit", (c) => setTimeout(() => finish(c), 500));
      child.on("close", (c) => finish(c));
      child.on("error", (e) => {
        text += `\n${e.message}`;
        finish(-1);
      });
    });
    const missing = EXPORTED.filter((f) => !existsSync(join(dest, f)));
    if (code !== 0 || missing.length) {
      mkdirSync(dirname(logFile), { recursive: true });
      writeFileSync(logFile, text);
      return { ok: false, detail: `exit ${code}${missing.length ? `, no ${missing.join(", ")}` : ""}` };
    }
    rmSync(logFile, { force: true });
    const old = join(scratch, "old");
    if (existsSync(out)) renameSync(out, old);
    renameSync(dest, out);
    return { ok: true, detail: "ok" };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

