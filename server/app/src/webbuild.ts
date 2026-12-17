/**
 * T-33: a party's build exports the real game to the web. Before this, every
 * party build (and so every playtest version and every game published to the
 * gallery) was T-15's dry status page: the gallery's Play button opened a
 * list of tasks, not the game. Now, when the server has Godot (the Docker
 * image sets GODOT), the build step runs `godot --export-release Web` on a
 * copy of the game folder into `<playDir>/<slug>/`, where T-16's playtest
 * freeze and T-29's publish already take it from. Without Godot, or when the
 * export fails, the dry page stays (the build still reports its tasks).
 *
 * BP_PLAY_BUILD=dry forces the dry page; =web needs Godot. Default: web when
 * GODOT (or BP_GODOT) is set, else dry.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DryPlayBuilder, type PlayBuilder } from "./agents.ts";

export interface WebPlayBuilderOptions {
  godot: string;
  /** Kills a stuck export (default 5 min). */
  timeoutMs?: number;
  log?: (line: string) => void;
}

/** Files a Web export must leave, else it failed. */
const EXPORTED = ["index.html", "index.js", "index.wasm", "index.pck"];

export class WebPlayBuilder implements PlayBuilder {
  private readonly dry = new DryPlayBuilder();
  constructor(private readonly o: WebPlayBuilderOptions) {}

  prepare(gameDir: string, opts?: { kit?: string }): Promise<void> {
    return this.dry.prepare(gameDir, opts);
  }

  async publish(input: Parameters<PlayBuilder["publish"]>[0]): Promise<{ path: string; ok: boolean; detail?: string }> {
    // The dry page first: it says how the tasks went, and stays when there is no game to export.
    const dry = await this.dry.publish(input);
    if (!existsSync(join(input.gameDir, "project.godot")) || !existsSync(join(input.gameDir, "export_presets.cfg"))) return dry;
    const out = join(input.playDir, input.slug);
    const t0 = Date.now();
    const r = await exportWeb(this.o.godot, input.gameDir, out, this.o.timeoutMs ?? 300_000);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (!r.ok) {
      this.o.log?.(`web build of ${input.slug} failed (${r.detail}); the dry page stays`);
      return { ...dry, detail: `${dry.detail ?? ""}; the web export failed (${r.detail})` };
    }
    this.o.log?.(`web build of ${input.slug} in ${secs} s`);
    return { ...dry, detail: `${dry.detail ?? ""}; exported for the web in ${secs} s` };
  }
}

/**
 * Exports `gameDir` (on a copy: the folder is a live git worktree) to the web
 * and swaps the result into `out` only when every file is there.
 */
export async function exportWeb(godot: string, gameDir: string, out: string, timeoutMs: number): Promise<{ ok: boolean; detail: string }> {
  const scratch = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const src = join(scratch, "game");
  const dest = join(scratch, "web");
  try {
    cpSync(gameDir, src, { recursive: true, filter: (p) => !/[/\\]\.git$/.test(p) && basename(p) !== "build" });
    mkdirSync(dest, { recursive: true });
    let text = "";
    const code = await new Promise<number | null>((done) => {
      const child = spawn(godot, ["--headless", "--path", src, "--export-release", "Web", join(dest, "index.html")], { stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (d) => (text += d));
      child.stderr.on("data", (d) => (text += d));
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
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(`${out}.export.log`, text);
      return { ok: false, detail: `exit ${code}${missing.length ? `, no ${missing.join(", ")}` : ""}` };
    }
    // The dry page's folder is replaced in one rename, so /play never serves half an export.
    const old = `${out}.old-${process.pid}-${Date.now()}`;
    if (existsSync(out)) renameSync(out, old);
    mkdirSync(dirname(out), { recursive: true });
    try {
      renameSync(dest, out);
    } catch {
      cpSync(dest, out, { recursive: true });
    }
    rmSync(old, { recursive: true, force: true });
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
