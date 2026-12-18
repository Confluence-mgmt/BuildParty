// The Roblox adapter (T-35, decision 0035): BuildParty's second EngineAdapter.
// A Roblox game is a Rojo project (default.project.json plus Luau files).
// check = Selene + StyLua --check + luau-lsp analyze; test = Lune specs
// against a small Roblox API mock layer; build = all of those plus
// rojo build; export = the .rbxl. There is no headless Roblox, so
// runHeadless, screenshot and liveReload are declared unsupported (callers
// skip them), and nothing here talks to Roblox: publishing is T-37's Open
// Cloud adapter, off until its key exists.
//
// The adapter never starts a process itself: run.ts is its launcher.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { REPO_ROOT } from "../../harness/src/checks.ts";
import type { Capability, CheckResult, EngineAdapter, EngineChecks, ExportResult, KitInfo, NewGameResult } from "../types.ts";
import { installRobloxTools, runRobloxCheck, ROBLOX_STEPS, type RobloxStep } from "./run.ts";

export interface RobloxAdapterOptions {
  /** Folder with the tools. Default: BP_ROBLOX_BIN, then the install.sh cache for the current tools.lock. */
  bin?: string;
  repoRoot?: string;
  /** Run checks where Linux namespaces are unavailable (not enforced). Default false: refuse. */
  allowUnisolated?: boolean;
}

const SUPPORTS: Record<Capability, boolean> = {
  newGame: true, check: true, test: true, build: true, runHeadless: false, screenshot: false, export: true, kits: true, liveReload: false,
};

const PROJECT = "default.project.json";
/** Kits live in games/_roblox/<slug>/ (T-36: obby, arena, tycoon; docs/features/roblox-kits.md). */
const KITS_DIR = "games/_roblox";
const KIT_LABELS: Record<string, string> = {
  arena: "Roblox arena (rounds, score)",
  obby: "Roblox obby (checkpoints, timer)",
  smoke: "Roblox smoke place",
  tycoon: "Roblox tycoon (plots, income, rebirths)",
};
/** Starter kits built for many players in one Roblox server (the smoke place is a toolchain canary). */
const MULTIPLAYER_KITS = new Set(["arena", "obby", "tycoon"]);
/** Never copied into a new game, at any depth: BuildParty's metadata, packages, place files and sourcemaps. */
const SKIP = /(^|[/\\])(\.buildparty|node_modules|sourcemap\.json|[^/\\]+\.rbxlx?)$/;
/** Skipped only at the kit's top level: check.sh's default output folder. A nested build/ folder is game code (T-35b). */
const SKIP_TOP = new Set(["build"]);

const QUICK: readonly RobloxStep[] = ["lint", "format", "analyze"];

export class RobloxAdapter implements EngineAdapter {
  readonly id = "roblox" as const;
  readonly label = "Roblox (Rojo)";
  readonly supports = SUPPORTS;
  readonly exportTargets = ["rbxl"] as const;
  private readonly root: string;

  constructor(private readonly o: RobloxAdapterOptions = {}) {
    this.root = o.repoRoot ?? REPO_ROOT;
  }

  /** The tools folder in use, if the tools are on this machine. */
  get bin(): string | undefined {
    const b = this.o.bin ?? process.env.BP_ROBLOX_BIN ?? defaultBin(this.root);
    return b && existsSync(join(b, "rojo")) && existsSync(join(b, "lune")) ? b : undefined;
  }

  available(): boolean {
    return this.bin !== undefined;
  }

  isGameDir(dir: string): boolean {
    return existsSync(join(dir, PROJECT)) && statSync(dir).isDirectory();
  }

  notGameReason(dir: string): string {
    return `${dir} is not a Roblox game folder (no ${PROJECT})`;
  }

  kits(): KitInfo[] {
    const dir = join(this.root, KITS_DIR);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((slug) => existsSync(join(dir, slug, PROJECT)))
      .sort()
      .map((slug) => ({ slug, label: KIT_LABELS[slug] ?? slug, multiplayer: MULTIPLAYER_KITS.has(slug), local: true }));
  }

  /** Copies a kit (games/_roblox/<kit>) into gameDir unless it already holds a project; standIn when the kit is missing. */
  async newGame(kit: string | undefined, gameDir: string, opts: { standIn?: string } = {}): Promise<NewGameResult> {
    if (this.isGameDir(gameDir)) return { ok: true, kit: kit ?? "", detail: "the folder already has a project" };
    const source = kit && /^[a-z0-9-]+$/.test(kit) ? join(this.root, KITS_DIR, kit) : undefined;
    const [from, used] = source && this.isGameDir(source) ? [source, kit!] : opts.standIn && this.isGameDir(opts.standIn) ? [opts.standIn, "stand-in"] : [undefined, ""];
    if (!from) return { ok: false, kit: kit ?? "", detail: kit ? `no Roblox kit ${kit} (kits: ${this.kits().map((k) => k.slug).join(", ")})` : "no kit given" };
    mkdirSync(gameDir, { recursive: true });
    for (const name of readdirSync(from)) {
      if (SKIP.test(name) || SKIP_TOP.has(name)) continue;
      cpSync(join(from, name), join(gameDir, name), { recursive: true, filter: (src) => !SKIP.test(src) });
    }
    return { ok: true, kit: used, detail: `copied ${used === "stand-in" ? "the stand-in game" : `kit ${used}`}` };
  }

  checks(opts: { quick?: boolean; allowUnisolated?: boolean } = {}): EngineChecks {
    return this.runner(opts.quick ? QUICK : ROBLOX_STEPS, opts.allowUnisolated);
  }

  check(gameDir: string, outDir: string): Promise<CheckResult> {
    return this.runner(QUICK).run(gameDir, outDir);
  }

  test(gameDir: string, outDir: string): Promise<CheckResult> {
    return this.runner(["test"]).run(gameDir, outDir);
  }

  build(gameDir: string, outDir: string): Promise<CheckResult> {
    return this.runner(ROBLOX_STEPS).run(gameDir, outDir);
  }

  async export(gameDir: string, target: string, outDir: string, opts: { timeoutMs?: number; logFile?: string; log?: (l: string) => void } = {}): Promise<ExportResult> {
    if (target !== "rbxl") return { ok: false, detail: `Roblox exports ${this.exportTargets.join(", ")}, not ${target}` };
    if (!this.isGameDir(gameDir)) return { ok: false, detail: this.notGameReason(gameDir) };
    // Build next to outDir, swap in only when the place file is there.
    const stage = join(dirname(outDir), `.${basename(outDir)}.tmp-${process.pid}-${Date.now()}`);
    rmSync(stage, { recursive: true, force: true });
    try {
      // Every step, not just build: an exported place has passed lint, types and tests.
      const r = await runRobloxCheck(gameDir, join(stage, ".work"), ROBLOX_STEPS, { ...this.runOpts(), timeoutMs: opts.timeoutMs });
      opts.log?.(r.logTail);
      // check.sh names the place after the resolved folder (a symlinked gameDir can differ, T-35b).
      const place = join(stage, ".work", `${basename(realpathSync(gameDir))}.rbxl`);
      if (!r.ok || !existsSync(place)) {
        // Name the failed steps; the log tail holds sandbox noise (T-35b).
        const failed = r.steps.filter((s) => !s.ok).map((s) => s.name);
        return { ok: false, detail: failed.length ? `failed: ${failed.join(", ")}` : "the build produced no place file" };
      }
      renameSync(place, join(stage, `${basename(gameDir)}.rbxl`));
      rmSync(join(stage, ".work"), { recursive: true, force: true });
      rmSync(outDir, { recursive: true, force: true });
      renameSync(stage, outDir);
      return { ok: true, detail: "ok", outDir };
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }

  private runOpts() {
    return { repoRoot: this.root, bin: this.need(), allowUnisolated: this.o.allowUnisolated };
  }

  private runner(steps: readonly RobloxStep[], allowUnisolated?: boolean): EngineChecks {
    return {
      prepare: () => this.o.bin ?? installRobloxTools(this.root),
      run: (copyDir, outDir) => runRobloxCheck(copyDir, outDir, steps, { ...this.runOpts(), allowUnisolated: allowUnisolated ?? this.o.allowUnisolated }),
    };
  }

  private need(): string {
    const b = this.bin;
    if (!b) throw new Error("no Roblox tools (run tools/roblox/install.sh, or set BP_ROBLOX_BIN)");
    return b;
  }
}

/** install.sh's cache folder for the current tools.lock (it names the folder by the lock's hash). */
export function defaultBin(repoRoot: string = REPO_ROOT): string | undefined {
  const lock = join(repoRoot, "tools/roblox/tools.lock");
  if (!existsSync(lock)) return undefined;
  const key = createHash("sha256").update(readFileSync(lock)).digest("hex").slice(0, 16);
  const dir = join(process.env.BP_ROBLOX_CACHE ?? join(process.env.HOME ?? homedir(), ".cache/buildparty/roblox"), key, "bin");
  return existsSync(join(dir, ".complete")) ? dir : undefined;
}

/** A Roblox adapter (options as RobloxAdapterOptions). */
export function robloxEngine(o: RobloxAdapterOptions = {}): RobloxAdapter {
  return new RobloxAdapter(o);
}
