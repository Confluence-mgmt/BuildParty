/**
 * T-33: a party's build exports the real game to the web. Before this, every
 * party build (and so every playtest version and every game published to the
 * gallery) was T-15's dry status page: the gallery's Play button opened a
 * list of tasks, not the game. Now, when the server has Godot (the Docker
 * image sets GODOT), the build step runs `godot --export-release Web` on a
 * copy of the game folder into `<playDir>/<slug>/`, where T-16's playtest
 * freeze and T-29's publish already take it from. Without Godot the dry page
 * stays. A failed export keeps the last good web build (the dry page only when
 * there never was one) and reports `ok: false`.
 *
 * The game's code is written by agents (and, after a remix, by another
 * party), and a headless export opens the project in the editor, which runs
 * `@tool` scripts and editor plugins. So the export runs with a minimal
 * environment (no server secrets), under `prlimit` caps when it exists, one
 * at a time per server, and its log goes outside the served play folder.
 *
 * BP_PLAY_BUILD=dry forces the dry page; =web needs Godot. Default: web when
 * GODOT (or BP_GODOT) is set, else dry.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { DryPlayBuilder, type PlayBuilder } from "./agents.ts";

export interface WebPlayBuilderOptions {
  godot: string;
  /** Kills a stuck export (default 5 min). */
  timeoutMs?: number;
  /** Where export logs go (default `<playDir>/../build-logs`; never inside the served play folder). */
  logDir?: string;
  log?: (line: string) => void;
}

/** Files a Web export must leave, else it failed. */
const EXPORTED = ["index.html", "index.js", "index.wasm", "index.pck"];

/** One export at a time per server (each is a full Godot editor process). */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export class WebPlayBuilder implements PlayBuilder {
  private readonly dry = new DryPlayBuilder();
  constructor(private readonly o: WebPlayBuilderOptions) {}

  prepare(gameDir: string, opts?: { kit?: string }): Promise<void> {
    return this.dry.prepare(gameDir, opts);
  }

  async publish(input: Parameters<PlayBuilder["publish"]>[0]): Promise<{ path: string; ok: boolean; detail?: string }> {
    const out = join(input.playDir, input.slug);
    const exported = () => existsSync(join(out, "index.pck"));
    const project = existsSync(join(input.gameDir, "project.godot")) && existsSync(join(input.gameDir, "export_presets.cfg"));
    // The dry page only where there is no web build to keep (it would overwrite the game's index.html).
    const dry = project && exported() ? await this.dryResult(input) : await this.dry.publish(input);
    if (!project) return dry;
    const t0 = Date.now();
    const logDir = this.o.logDir ?? join(dirname(input.playDir), "build-logs");
    const r = await oneAtATime(() => exportWeb(this.o.godot, input.gameDir, out, this.o.timeoutMs ?? 300_000, join(logDir, `${input.slug}.export.log`)));
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (!r.ok) {
      this.o.log?.(`web build of ${input.slug} failed (${r.detail}); ${exported() ? "the last web build stays" : "the dry page stays"}`);
      return { ...dry, ok: false, detail: `${dry.detail ?? ""}; the web export failed (${r.detail})${exported() ? ", the last web build stays" : ""}` };
    }
    this.o.log?.(`web build of ${input.slug} in ${secs} s`);
    return { ...dry, detail: `${dry.detail ?? ""}; exported for the web in ${secs} s` };
  }

  /** The dry builder's verdict on the tasks, without writing its page (into a throwaway folder). */
  private async dryResult(input: Parameters<PlayBuilder["publish"]>[0]) {
    const scratch = mkdtempSync(join(dirname(join(input.playDir, input.slug)), `.${input.slug}.dry-`));
    try {
      const r = await this.dry.publish({ ...input, playDir: scratch });
      return { ...r, path: `/play/${input.slug}/` };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}

/** Only the folder's own `.git` and `build/`, not any file or folder of that name deeper down. */
const skipTop = (root: string) => (p: string) => {
  const rel = relative(root, p);
  return rel !== ".git" && rel !== "build" && !rel.startsWith(`.git${sep}`) && !rel.startsWith(`build${sep}`);
};

/** The environment an export gets: no server secrets; its own home; the real data home (export templates). */
function exportEnv(scratch: string): NodeJS.ProcessEnv {
  const real = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: join(scratch, "home"),
    XDG_CONFIG_HOME: join(scratch, "home", ".config"),
    XDG_CACHE_HOME: join(scratch, "home", ".cache"),
    XDG_DATA_HOME: real,
  };
}

const HAS_PRLIMIT = spawnSync("prlimit", ["--version"], { stdio: "ignore" }).status === 0;

/**
 * Exports `gameDir` (on a copy: the folder is a live git worktree) to the web
 * and swaps the result into `out` only when every file is there. Scratch
 * folders sit next to `out` (same file system, so the swap is two renames,
 * never a copy) with a leading dot, which /play does not serve.
 */
export async function exportWeb(godot: string, gameDir: string, out: string, timeoutMs: number, logFile: string): Promise<{ ok: boolean; detail: string }> {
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
    mkdirSync(dest, { recursive: true });
    mkdirSync(join(scratch, "home"), { recursive: true });
    const args = ["--headless", "--path", src, "--export-release", "Web", join(dest, "index.html")];
    // CPU seconds and file size caps (memory caps break Godot's large address-space reservations).
    const [cmd, argv] = HAS_PRLIMIT ? ["prlimit", ["--cpu=900", `--fsize=${2 * 1024 ** 3}`, "--", godot, ...args]] : [godot, args];
    let text = "";
    const code = await new Promise<number | null>((done) => {
      const child = spawn(cmd, argv as string[], { stdio: ["ignore", "pipe", "pipe"], env: exportEnv(scratch) });
      child.stdout.on("data", (d) => (text = (text + d).slice(-200_000)));
      child.stderr.on("data", (d) => (text = (text + d).slice(-200_000)));
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.on("close", (c) => {
        clearTimeout(timer);
        done(c);
      });
      child.on("error", (e) => {
        text += `\n${e.message}`;
        done(-1);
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

/** The party server's default builder, from the environment (see the file comment). */
export function playBuilderFromEnv(env: NodeJS.ProcessEnv, log?: (line: string) => void): PlayBuilder {
  const mode = (env.BP_PLAY_BUILD ?? "").toLowerCase();
  const godot = env.GODOT || env.BP_GODOT;
  if (mode === "dry") return new DryPlayBuilder();
  if (mode === "web" && !godot) throw new Error("BP_PLAY_BUILD=web needs GODOT (the Godot binary with the Web export templates)");
  if (mode && mode !== "web") throw new Error(`BP_PLAY_BUILD must be web or dry, not ${mode}`);
  return godot ? new WebPlayBuilder({ godot, log }) : new DryPlayBuilder();
}
