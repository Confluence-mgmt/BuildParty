// Types for the gate pipeline. The harness-facing ones (GateRunner,
// GateReport, GateInput) live in server/harness/src/types.ts.
import type { CheckResult, Usage, Verdict } from "../../harness/src/types.ts";
import type { Demo, DemoResult } from "./demo.ts";

export type { GateInput, GateName, GateOutcome, GateReport, GateRunner } from "../../harness/src/types.ts";

/** Gate 1: does the change build (import, scripts load, optional CI steps)? */
export interface BuildGate {
  run(copyDir: string, outDir: string): Promise<CheckResult>;
}

export interface PlaytestCheck {
  name: "report-intact" | "started" | "no-crash" | "no-errors" | "main-loop" | "player-moves" | "demo" | "demo-setup";
  ok: boolean;
  detail: string;
  /** Not applicable to this game (no player node, no movement actions). */
  skipped?: boolean;
}

export interface MoveProbe {
  name: string;
  action: string;
  seconds: number;
  moved: number[];
  distance: number;
}

export interface PlaytestReport {
  ok: boolean;
  /** Plain words: the first failing check, or a one-line summary. */
  reason: string;
  checks: PlaytestCheck[];
  /** Game seconds played (fixed frame rate, so deterministic). */
  seconds: number;
  frames: number;
  /** Real frames per second the run managed (machine-dependent, informational). */
  realFps?: number;
  /** Game time of the last heartbeat before a crash. */
  crashedAt?: number;
  errors: string[];
  screenshots: string[];
  /** Contact sheet of frames across the input probe (motion). */
  sequence?: string;
  /** Start-menu buttons the playtester pressed before play, in order (labels as the game showed them). */
  menuPresses?: string[];
  /** The first screenshot is the first screen, shot before the first menu press. */
  firstScreen?: boolean;
  player?: string;
  probes: MoveProbe[];
  logPath: string;
  logTail: string;
}

/** A demo run (T-08c): the basics plus the demo's expectation results. */
export interface DemoReport extends PlaytestReport {
  demo: DemoResult;
}

/** Gate 2: play the change. */
export interface Playtester {
  run(copyDir: string, outDir: string): Promise<PlaytestReport>;
  /** Replay a validated input demo (T-08c). Playtesters without it can't check mechanic tasks. */
  demo?(copyDir: string, outDir: string, demo: Demo, file: string): Promise<DemoReport>;
}

/**
 * Everything the reviewer may see. Like the T-05 judge, it is code-blind: no
 * diff, no source, no file paths inside the game. Only what a player would see
 * plus what the playtest measured.
 */
export interface ReviewerInput {
  task: string;
  acceptance: string[];
  gameSoul?: string;
  styleBible?: string;
  /** Absolute paths to PNGs: playtest screenshots, then the frame sequence. */
  screenshots: string[];
  /** The playtester's findings in plain words (checks, probes, numbers). */
  playtest: string;
  /** Error lines the playtester extracted from the run (untrusted program output). Not the raw log. */
  runLog: string;
  /**
   * T-08c: the input demo's evidence in plain words (inputs, each expectation
   * and its measured value). Its frames come first in `screenshots`. Absent
   * when the task had no demo.
   */
  demo?: string;
}

/** Gate 3: does it match the task, the GameSoul and the look? */
export interface Reviewer {
  review(input: ReviewerInput): Promise<{ verdict: Verdict; usage: Usage }>;
}
