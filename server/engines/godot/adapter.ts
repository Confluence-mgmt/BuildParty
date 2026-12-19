// The Godot adapter (T-34): BuildParty's first EngineAdapter. It changes who
// calls Godot, not what Godot does: every method hands off to the code that
// already ran it (the harness's sandboxed CI checks, the gates' playtester,
// live reload's .pck exporter, the party server's web export and parse gate),
// so every M1 to M4 test still passes unchanged.
//
// The adapter itself never starts a process (tests/lint.test.ts checks it):
// Godot runs only through those launchers, which T-26c puts behind its one
// party-code launcher (server/sandbox runGodot).
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { GodotChecks, REPO_ROOT } from "../../harness/src/checks.ts";
import { GodotPlaytester } from "../../gates/src/playtest.ts";
import { KITS, kitBySlug, kitFolder } from "../../flow/src/kits.ts";
import { buildPack, importGame } from "../../livereload/src/pack.ts";
import type { Demo } from "../../gates/src/demo.ts";
import type {
  Capability, CheckResult, CheckRunner, DemoReport, EngineAdapter, ExportResult, FileCheckOptions, FileCheckResult, KitInfo, LiveReloadHooks,
  NewGameResult, PlayOptions, PlaytestReport, Playtester,
} from "../types.ts";
import { checkChangedScripts } from "./filecheck.ts";
import { exportDesktop, type DesktopExportOptions, type DesktopExportResult } from "./export-desktop/index.ts";
import { exportWeb } from "./webexport.ts";

export interface GodotAdapterOptions {
  /** The Godot binary. Default: GODOT, then BP_GODOT (unset: available() is false). */
  godot?: string;
  /** An empty godot means "no Godot here" (the parse gate accepts, unchecked) instead of reading the environment. */
  optional?: boolean;
  repoRoot?: string;
  /**
   * Default for checks and play: run Godot even where Linux namespaces are
   * unavailable (network and filesystem then not enforced). Default false
   * (refuse); the real-Godot tests set it, as the harness's and gates' do.
   */
  allowUnisolated?: boolean;
}

const SUPPORTS: Record<Capability, boolean> = {
  newGame: true, check: true, test: true, build: true, runHeadless: true, screenshot: true, export: true, kits: true, liveReload: true,
};

/** Test-only addons stay with the kit (CI copies them in; the harness checks bring their own). */
const KIT_SKIP_TOP = new Set([".buildparty", ".godot", "build"]);
const TEST_ADDON = /[/\\]addons[/\\](gut|buildparty_ci)$/;

export class GodotAdapter implements EngineAdapter {
  readonly id = "godot" as const;
  readonly label = "Godot 4.6";
  readonly supports = SUPPORTS;
  /** "desktop" (T-45): Windows, Linux and macOS (unsigned) builds laid out for Steam, see export-desktop/. */
  readonly exportTargets = ["web", "desktop"] as const;
  readonly liveReload: LiveReloadHooks;
  private readonly root: string;
  private readonly bin: string | undefined;

  constructor(private readonly o: GodotAdapterOptions = {}) {
    this.root = o.repoRoot ?? REPO_ROOT;
    this.bin = o.godot !== undefined || o.optional ? o.godot || undefined : process.env.GODOT || process.env.BP_GODOT || undefined;
    this.liveReload = {
      prepare: (gameDir, logFile) => importGame(this.need(), gameDir, logFile),
      pack: (opts) => buildPack({ godot: this.need(), ...opts }),
    };
  }

  /** The Godot binary in use, if any. */
  get godot(): string | undefined {
    return this.bin;
  }

  available(): boolean {
    return !!this.bin;
  }

  isGameDir(dir: string): boolean {
    return existsSync(join(dir, "project.godot")) && statSync(dir).isDirectory();
  }

  notGameReason(dir: string): string {
    return `${dir} is not a Godot game folder (no project.godot)`;
  }

  kits(): KitInfo[] {
    return KITS.map((k) => ({
      slug: k.slug,
      label: k.label,
      multiplayer: k.policy === "multiplayer",
      local: existsSync(join(this.kitSource(k.slug) ?? "/nonexistent", "project.godot")),
    }));
  }

  /** Where a kit's files are on this machine: games/_kits/<name> for a shared-world kit, the vendored template otherwise. */
  private kitSource(slug: string): string | undefined {
    const kit = kitBySlug(slug);
    if (!kit) return undefined;
    const folder = kitFolder(kit);
    return join(this.root, folder ?? join("vendor/summer/templates", kit.slug));
  }

  /**
   * Copies a kit into gameDir unless it already holds a project. A party's
   * multiplayer kit (T-19) first; else `standIn` (the party server's dry
   * stand-in, games/smoke) when given; else the kit's vendored template.
   */
  async newGame(kit: string | undefined, gameDir: string, opts: { standIn?: string } = {}): Promise<NewGameResult> {
    if (existsSync(join(gameDir, "project.godot"))) return { ok: true, kit: kit ?? "", detail: "the folder already has a project" };
    mkdirSync(gameDir, { recursive: true });
    const k = kit ? kitBySlug(kit) : undefined;
    const folder = k ? kitFolder(k) : undefined;
    const shared = folder ? join(this.root, folder) : undefined;
    const vendored = k && !folder ? this.kitSource(k.slug) : undefined;
    const has = (d: string | undefined): d is string => !!d && existsSync(join(d, "project.godot"));
    const [from, used] = has(shared) ? [shared, k!.slug] : opts.standIn ? [opts.standIn, "stand-in"] : has(vendored) ? [vendored, k!.slug] : [undefined, ""];
    if (!from) return { ok: false, kit: kit ?? "", detail: kit ? `kit ${kit} is not on this machine (fetch it with scripts/vendor/sync.sh)` : "no kit given" };
    for (const name of readdirSync(from)) {
      if (KIT_SKIP_TOP.has(name)) continue;
      cpSync(join(from, name), join(gameDir, name), { recursive: true, filter: (src) => !TEST_ADDON.test(src) });
    }
    return { ok: true, kit: used, detail: `copied ${used === "stand-in" ? "the stand-in game" : `kit ${used}`}` };
  }

  checks(opts: { quick?: boolean; allowUnisolated?: boolean; mode?: "check" | "import" | "test" } = {}): GodotChecks {
    return new GodotChecks({
      allowUnisolated: opts.allowUnisolated ?? this.o.allowUnisolated,
      mode: opts.mode ?? (opts.quick ? "import" : "check"),
      ...(this.o.godot ? { godot: this.o.godot } : {}),
      ...(this.o.repoRoot ? { repoRoot: this.o.repoRoot } : {}),
    });
  }

  check(gameDir: string, outDir: string): Promise<CheckResult> {
    return this.checks({ quick: true }).run(gameDir, outDir);
  }

  test(gameDir: string, outDir: string): Promise<CheckResult> {
    return this.checks({ mode: "test" }).run(gameDir, outDir);
  }

  build(gameDir: string, outDir: string): Promise<CheckResult> {
    return this.checks().run(gameDir, outDir);
  }

  checkChanged(gameDir: string, baseDir: string, opts: FileCheckOptions = {}): Promise<FileCheckResult> {
    return checkChangedScripts(this.bin, gameDir, baseDir, opts.classCache);
  }

  playtester(checks: CheckRunner, opts: PlayOptions = {}): Playtester {
    if (!(checks instanceof GodotChecks)) throw new Error("the Godot playtester needs the Godot adapter's checks()");
    return new GodotPlaytester(checks, opts);
  }

  private player(opts: PlayOptions = {}): GodotPlaytester {
    const checks = new GodotChecks({ godot: this.need(), allowUnisolated: this.o.allowUnisolated, ...(this.o.repoRoot ? { repoRoot: this.o.repoRoot } : {}) });
    return new GodotPlaytester(checks, opts);
  }

  runHeadless(gameDir: string, outDir: string, opts?: PlayOptions): Promise<PlaytestReport> {
    return this.player(opts).run(gameDir, outDir);
  }

  runDemo(gameDir: string, outDir: string, demo: Demo, file: string, opts?: PlayOptions): Promise<DemoReport> {
    return this.player(opts).demo(gameDir, outDir, demo, file);
  }

  async screenshot(gameDir: string, outDir: string, opts?: PlayOptions): Promise<string[]> {
    const r = await this.runHeadless(gameDir, outDir, opts);
    return r.screenshots;
  }

  async export(gameDir: string, target: string, outDir: string, opts: { timeoutMs?: number; logFile?: string; log?: (l: string) => void } = {}): Promise<ExportResult> {
    if (target === "desktop") {
      const r = await this.desktop(gameDir, outDir, { timeoutMs: opts.timeoutMs, logFile: opts.logFile, log: opts.log });
      return r.ok ? { ok: true, detail: r.detail, outDir } : { ok: false, detail: r.detail };
    }
    if (target !== "web") return { ok: false, detail: `Godot exports ${this.exportTargets.join(", ")}, not ${target}` };
    const r = await exportWeb(this.need(), gameDir, outDir, opts.timeoutMs ?? 300_000, opts.logFile ?? `${outDir}.export.log`, opts.log);
    return r.ok ? { ...r, outDir } : r;
  }

  /** T-45: export("desktop") with its options (platforms, the game's id and version for file names and desktop.json). */
  async desktop(gameDir: string, outDir: string, opts: DesktopExportOptions = {}): Promise<DesktopExportResult> {
    return exportDesktop(this.need(), gameDir, outDir, opts);
  }

  private need(): string {
    if (!this.bin) throw new Error("no Godot binary (set GODOT, or install it with scripts/ci/install-godot.sh)");
    return this.bin;
  }
}

/** A Godot adapter (options as GodotAdapterOptions). */
export function godotEngine(o: GodotAdapterOptions = {}): GodotAdapter {
  return new GodotAdapter(o);
}
