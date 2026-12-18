// The engine adapter interface (T-34, decision 0034). The harness, the gates,
// live reload and the studio pipeline talk to a game engine only through an
// EngineAdapter. Godot is the first adapter (server/engines/godot/); Roblox
// (T-35) is next. Each capability says whether the engine supports it, so
// callers skip a step the engine cannot do (for example, no screenshot on
// Roblox) instead of failing it.
//
// The result shapes are the harness's and the gates' own (CheckResult,
// PlaytestReport): T-34 changes who calls Godot, not what comes back.
import type { CheckResult, CheckRunner } from "../harness/src/types.ts";
import type { Demo } from "../gates/src/demo.ts";
import type { DemoReport, PlaytestReport, Playtester } from "../gates/src/types.ts";

export type { CheckResult, CheckRunner, DemoReport, PlaytestReport, Playtester };

/** Engines BuildParty knows. Only the ones in the registry (registry.ts) can be used. */
export const ENGINE_IDS = ["godot", "roblox"] as const;
export type EngineId = (typeof ENGINE_IDS)[number];
/** What a game made before T-34 (no engine field) is. */
export const DEFAULT_ENGINE: EngineId = "godot";

/** Every capability an adapter can have, in pipeline order. */
export const CAPABILITIES = ["newGame", "check", "test", "build", "runHeadless", "screenshot", "export", "kits", "liveReload"] as const;
export type Capability = (typeof CAPABILITIES)[number];
/** Every adapter must do these; the rest are optional per engine. */
export const REQUIRED: readonly Capability[] = ["newGame", "check", "build", "export", "kits"];

/** A starting point for a new game, in the engine's own terms. */
export interface KitInfo {
  slug: string;
  label: string;
  /** Shared-world kit (friends play in one live world). */
  multiplayer: boolean;
  /** Ready to copy now. False: it must be fetched first (network), so newGame refuses it offline. */
  local: boolean;
}

export interface NewGameResult {
  ok: boolean;
  /** The kit actually used (a missing kit can fall back to the engine's stand-in). */
  kit: string;
  detail: string;
}

export interface FileCheckOptions {
  /** Where the engine's cached project index from the good build is (Godot: the global class cache), if any. */
  classCache?: () => string | undefined;
}

/** The result of a check limited to changed files: the merge queue's rebase gate. */
export interface FileCheckResult {
  ok: boolean;
  /** Plain-words summary, or the first errors. */
  reason: string;
  /** How many files were checked. */
  checked: number;
}

export interface ExportResult {
  ok: boolean;
  /** "ok", or why not (exit code, missing files). */
  detail: string;
  /** Where the build is (only when ok). */
  outDir?: string;
}

export interface PlayOptions {
  /** Game seconds to play. */
  seconds?: number;
  seed?: number;
  maxErrors?: number;
  display?: "auto" | "headless";
  timeoutMs?: number;
}

/** An engine's build-check runner: the harness's CheckRunner, plus a one-time install of the engine's tools. */
export interface EngineChecks extends CheckRunner {
  /** Install the tools for gameDir with network on, outside the sandbox (a trusted step). Returns the tool path. */
  prepare?(gameDir: string, opts?: { templates?: boolean }): string;
}

/** Live reload: changes go into a running shared world without a restart. */
export interface LiveReloadHooks {
  /** Make a game folder ready to run or patch (Godot: fills .godot/). Throws on failure. */
  prepare(gameDir: string, logFile: string): Promise<void>;
  /** Package changed files (game-relative res:// paths) as one patch file. Throws with the log tail on failure. */
  pack(opts: { gameDir: string; files: string[]; outFile: string; scratchRoot?: string }): Promise<{ file: string; sha256: string; bytes: number; ms: number }>;
}

/**
 * One engine. Optional members are present exactly when `supports` says so
 * (the conformance suite checks it). Callers ask `supports` first.
 */
export interface EngineAdapter {
  readonly id: EngineId;
  /** Shown to people ("Godot 4.6"). */
  readonly label: string;
  readonly supports: Readonly<Record<Capability, boolean>>;
  /** Export targets this engine can build ("web", later "windows", "rbxl", ...). */
  readonly exportTargets: readonly string[];

  /** Whether the tools this adapter runs are on this machine (Godot: a binary). Unit tests run without them. */
  available(): boolean;
  /** Whether dir is a game project of this engine. */
  isGameDir(dir: string): boolean;
  /** Why dir is not a game of this engine (for error messages). */
  notGameReason(dir: string): string;

  /** Kits a new game can start from. */
  kits(): KitInfo[];
  /** Copy a kit into gameDir (a folder that already holds a project is left alone). standIn: copy this folder when the kit is not on this machine. */
  newGame(kit: string | undefined, gameDir: string, opts?: { standIn?: string }): Promise<NewGameResult>;

  /**
   * The engine's build-check runner (lint, typecheck, load). quick: only the
   * import and load, no tests or export. Used as the harness's CheckRunner
   * and the gates' build gate.
   */
  checks(opts?: { quick?: boolean; allowUnisolated?: boolean }): EngineChecks;
  /** Lint and typecheck a game (the quick build check: import and load, no tests, no export). */
  check(gameDir: string, outDir: string): Promise<CheckResult>;
  /**
   * Check only what differs between gameDir and baseDir, a game that was good
   * (the live game): the merge queue's rebase gate. Works without the
   * engine's tools (accepts, and says it did not check). Optional.
   */
  checkChanged?(gameDir: string, baseDir: string, opts?: FileCheckOptions): Promise<FileCheckResult>;
  /** Run the game's own unit tests. */
  test?(gameDir: string, outDir: string): Promise<CheckResult>;
  /** The full build check: everything CI runs on a game (Godot: import, GUT, Web export, screenshot). */
  build(gameDir: string, outDir: string): Promise<CheckResult>;

  /** Headless play: the gates' playtester for this engine. */
  playtester?(checks: CheckRunner, opts?: PlayOptions): Playtester;
  /** Play the game headless for a few game seconds and report. */
  runHeadless?(gameDir: string, outDir: string, opts?: PlayOptions): Promise<PlaytestReport>;
  /** Replay a validated input demo (T-08c). */
  runDemo?(gameDir: string, outDir: string, demo: Demo, file: string, opts?: PlayOptions): Promise<DemoReport>;
  /** Screenshots of the running game (absolute PNG paths). */
  screenshot?(gameDir: string, outDir: string, opts?: PlayOptions): Promise<string[]>;

  /** Build the game for a target in exportTargets, swapped into outDir only when complete. */
  export(gameDir: string, target: string, outDir: string, opts?: { timeoutMs?: number; logFile?: string; log?: (l: string) => void }): Promise<ExportResult>;

  liveReload?: LiveReloadHooks;
}
