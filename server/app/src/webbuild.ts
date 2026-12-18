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
 * environment (no server secrets) in its own user and PID namespace (the
 * server's process is out of sight; no capabilities, so its /proc stays
 * private), under `prlimit` caps when it exists,
 * one at a time per server, killed with everything it started after 5 min,
 * and its log goes outside the served play folder.
 *
 * BP_PLAY_BUILD=dry forces the dry page; =web needs Godot. Default: web when
 * GODOT (or BP_GODOT) is set, else dry.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { godotEngine } from "../../engines/godot/adapter.ts";
import { DryPlayBuilder, type PlayBuilder } from "./agents.ts";

// T-34: the export itself is Godot's, behind the engine adapter (server/engines/godot/webexport.ts).
export { exportIsolated, exportWeb } from "../../engines/godot/webexport.ts";

export interface WebPlayBuilderOptions {
  godot: string;
  /** Kills a stuck export (default 5 min). */
  timeoutMs?: number;
  /** Where export logs go (default `<playDir>/../build-logs`; never inside the served play folder). */
  logDir?: string;
  log?: (line: string) => void;
}

/** One export at a time per server (each is a full Godot editor process): party builds and live-world builds share it. */
let queue: Promise<unknown> = Promise.resolve();
export function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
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
    const engine = godotEngine({ godot: this.o.godot });
    const r = await oneAtATime(() =>
      engine.export(input.gameDir, "web", out, { timeoutMs: this.o.timeoutMs ?? 300_000, logFile: join(logDir, `${input.slug}.export.log`), log: this.o.log }),
    );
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

/** The party server's default builder, from the environment (see the file comment). */
export function playBuilderFromEnv(env: NodeJS.ProcessEnv, log?: (line: string) => void): PlayBuilder {
  const mode = (env.BP_PLAY_BUILD ?? "").toLowerCase();
  const godot = env.GODOT || env.BP_GODOT;
  if (mode === "dry") return new DryPlayBuilder();
  if (mode === "web" && !godot) throw new Error("BP_PLAY_BUILD=web needs GODOT (the Godot binary with the Web export templates)");
  if (mode && mode !== "web") throw new Error(`BP_PLAY_BUILD must be web or dry, not ${mode}`);
  return godot ? new WebPlayBuilder({ godot, log }) : new DryPlayBuilder();
}
