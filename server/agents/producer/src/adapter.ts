// Thin adapter from an approved party plan to the T-05 harness (with the T-07
// gates when T-15 wires them): one harness run per lane task, in plan order,
// with Board task status and StatusLine updates. The adapter decides nothing
// about the work; the harness and its gates do.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Gate } from "@buildparty/protocol";
import { REPO_ROOT } from "./model.ts";
import type { PartyPlan, PartyTask } from "./producer.ts";
import type { RealizeEvent, RealizeLink } from "./types.ts";
import { meteredRunner } from "../../../budget/src/registry.ts";
import { harnessAcceptance } from "./planlint.ts";

export const HARNESS_BIN = join(REPO_ROOT, "server/harness/bin/harness.mjs");

export interface HarnessCall {
  gameDir: string;
  /** The text passed to `harness run --task`. */
  task: string;
  acceptance: string[];
  out: string;
  taskId: string;
  laneId: string;
  /** T-47 (PR 70's party gap): the plan says the task adds or changes a mechanic, so the gates require its input demo. */
  mechanic?: boolean;
}

/** The parts of T-05's HarnessResult the adapter reads. */
export interface HarnessOutcome {
  status: "passed" | "failed" | "budget_exceeded" | "error";
  failedGate?: "build" | "playtest" | "reviewer" | "merge";
  attempts?: { gates?: { gate: string; ok: boolean; skipped?: boolean }[]; changedFiles?: string[]; worker?: { summary?: string } }[];
  cost?: { usd: number };
  failureReport?: string;
  error?: string;
  /** T-47: nothing ran because AI building is paused (no key in production); the task waits, it did not fail. */
  paused?: boolean;
  /** T-47: which workers ran it (dry: T-15's stand-ins). */
  workers?: "real" | "dry";
  /** T-47 item 6: the run's Board record (real runs: the worker's summary, demo frames as file paths). */
  record?: TaskRecord;
}

export type HarnessRunner = (call: HarnessCall) => Promise<HarnessOutcome>;

/** T-47 item 6: what a finished task shows on the Board (Task.changes, Task.evidence). */
export interface TaskRecord {
  changes?: string[];
  evidence?: { mode: "real" | "dry"; frames: string[]; demo?: { passed: number; failed: number }; files?: number };
}

/** Board task id for a plan task: `P-01` in revision 1, `r2-P-01` after a revision. */
export function boardTaskId(revision: number, planId: string): string {
  return revision === 1 ? planId : `r${revision}-${planId}`;
}

/** Same task text as T-06's plan check: `<title>: <task>`. */
export function harnessTask(t: PartyTask): string {
  return `${t.title}: ${t.task}`;
}

/**
 * Runs `harness run` as a child process. `fake: true` is the $0 dry run
 * (fake models and checks, no merge); otherwise it needs ANTHROPIC_API_KEY
 * and Godot, and T-15 should pass the gates runner from server/e2e instead.
 */
export function cliHarnessRunner(opts: { fake: boolean; bin?: string; extraArgs?: string[] }): HarnessRunner {
  // T-32b: the run's cost (from the harness result) goes on the party's meter for its task and lane,
  // once, whoever called it (a plan task or a call-out fix).
  return meteredRunner(cliRun(opts));
}

function cliRun(opts: { fake: boolean; bin?: string; extraArgs?: string[] }): HarnessRunner {
  return (c) =>
    new Promise((res, rej) => {
      const args = [
        opts.bin ?? HARNESS_BIN, "run", ...(opts.fake ? ["--fake"] : []),
        "--game", resolve(c.gameDir), "--task", c.task, ...c.acceptance.flatMap((a) => ["--accept", a]),
        "--out", resolve(c.out), ...(opts.extraArgs ?? []),
      ];
      const env = opts.fake ? { ...process.env, ANTHROPIC_API_KEY: "" } : process.env;
      const p = spawn(process.execPath, args, { cwd: REPO_ROOT, env });
      let stdout = "";
      let stderr = "";
      p.stdout.on("data", (d) => (stdout += d));
      p.stderr.on("data", (d) => (stderr += d));
      p.on("error", rej);
      p.on("close", (code) => {
        try {
          res(JSON.parse(stdout) as HarnessOutcome);
        } catch {
          res({ status: "error", error: `harness exited ${code}: ${(stderr || stdout).slice(-1500)}` });
        }
      });
    });
}

/** Gate results for the Board from a harness outcome. */
export function gateOf(r: HarnessOutcome): Gate {
  const g: Gate = { build: "pending", playtest: "pending", reviewer: "pending" };
  const last = r.attempts?.at(-1)?.gates;
  if (last?.length) {
    for (const o of last) if (o.gate in g && !o.skipped) g[o.gate as keyof Gate] = o.ok ? "pass" : "fail";
    // T-38: no headless playtest for the engine (Roblox): the gate says skipped, never pass.
    const play = last.find((o) => o.gate === "playtest");
    if (play?.skipped && play.ok) g.playtest = "skipped";
    return g;
  }
  if (r.status === "passed") return { build: "pass", playtest: "pass", reviewer: "pass" }; // harness checks + judge passed (no gates wired)
  if (r.failedGate && r.failedGate in g) g[r.failedGate as keyof Gate] = "fail";
  return g;
}

export const laneAgent = (laneId: string) => `lane:${laneId}`;

export class HarnessAdapter {
  private queued: PartyTask[] = [];
  /** T-32b: tasks of paused lanes (a friend left), kept in plan order until the host decides. Never dropped. */
  private parkedTasks: PartyTask[] = [];
  private plan?: PartyPlan;
  results = new Map<string, HarnessOutcome>();
  /** True while runAll works through the queue. */
  running = false;

  constructor(
    private link: RealizeLink,
    private opts: {
      gameDir: string;
      outDir: string;
      runner: HarnessRunner;
      emit?: (e: RealizeEvent) => void;
      /** T-32b: a lane whose tasks wait (its friend left and the host has not decided yet, or kept it for later). */
      paused?: (laneId: string) => boolean;
      /** T-47 item 6: the Board record of a finished run (diff summary, demo frames). Default: none. */
      record?: (taskId: string, r: HarnessOutcome) => TaskRecord | undefined;
      /** T-47 item 5: AI building is paused (no key in production): told once per paused run. */
      onPaused?: (r: HarnessOutcome) => void;
      /** T-94: awaited before each task starts (the party lets friends' own asks go first). */
      beforeTask?: () => Promise<void>;
    },
  ) {}

  /** Queue every task of an approved plan; each lane gets a "queued" status line. */
  queue(plan: PartyPlan): string[] {
    if (!this.link.board().party.planApproved) throw new Error("the plan is not approved");
    this.plan = plan;
    this.queued = [...plan.tasks];
    this.parkedTasks = [];
    for (const lane of plan.lanes) {
      const n = plan.tasks.filter((t) => t.laneId === lane.id).length;
      if (n) this.status(lane.id, `${lane.name}: ${n} task${n === 1 ? "" : "s"} queued`, 0);
    }
    const ids = plan.tasks.map((t) => boardTaskId(plan.revision, t.id));
    this.opts.emit?.({ type: "queued", taskIds: ids });
    return ids;
  }

  get pending(): string[] {
    return this.queued.map((t) => t.id);
  }

  /** Plan ids of tasks parked because their lane is paused. */
  get parked(): string[] {
    return this.parkedTasks.map((t) => t.id);
  }

  /**
   * Tasks parked in lanes that are no longer paused go back into the queue,
   * in plan order (with any parked task that waited on them). Returns how many.
   */
  resume(): number {
    const plan = this.plan;
    if (!plan || !this.parkedTasks.length) return 0;
    const paused = this.opts.paused ?? (() => false);
    const back: PartyTask[] = [];
    const still: PartyTask[] = [];
    for (const t of this.parkedTasks) {
      const waitsOn = t.dependsOn.some((d) => still.some((x) => x.id === d));
      (paused(t.laneId) || waitsOn ? still : back).push(t);
    }
    if (!back.length) return 0;
    this.parkedTasks = still;
    const order = new Map(plan.tasks.map((t, i) => [t.id, i]));
    this.queued = [...this.queued, ...back].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    for (const t of back) {
      const lane = plan.lanes.find((l) => l.id === t.laneId);
      this.status(t.laneId, `${lane?.name ?? t.laneId}: ${t.title} queued again`, 0);
    }
    return back.length;
  }

  /** Runs the queue in order. A task whose dependency failed is skipped (left todo). */
  async runAll(): Promise<void> {
    const plan = this.plan;
    if (!plan || this.running) return;
    this.running = true;
    try {
      await this.drain(plan);
    } finally {
      this.running = false;
    }
  }

  private async drain(plan: PartyPlan): Promise<void> {
    // Failures from earlier runs count too: a parked task that resumes later must not build on a broken base.
    const failed = new Set<string>(plan.tasks.filter((t) => { const r = this.results.get(boardTaskId(plan.revision, t.id)); return r && r.status !== "passed"; }).map((t) => t.id));
    const total = plan.tasks.length;
    let finished = plan.tasks.filter((t) => this.results.has(boardTaskId(plan.revision, t.id))).length;
    while (this.queued.length) {
      const t = this.queued.shift()!;
      const id = boardTaskId(plan.revision, t.id);
      const lane = plan.lanes.find((l) => l.id === t.laneId)!;
      // T-32b: a paused lane's task (or one that needs a parked task) waits; it is never dropped.
      if (this.opts.paused?.(t.laneId) || t.dependsOn.some((d) => this.parkedTasks.some((x) => x.id === d))) {
        this.parkedTasks.push(t);
        this.status(t.laneId, `${lane.name}: ${t.title} parked (lane paused)`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "parked" });
        continue;
      }
      const blocker = t.dependsOn.find((d) => failed.has(d));
      if (blocker) {
        failed.add(t.id);
        this.status(t.laneId, `${t.title}: waiting, ${blocker} failed`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "skipped", detail: `${blocker} failed` });
        continue;
      }
      await this.opts.beforeTask?.();
      this.act("setTaskStatus", { taskId: id, status: "doing", progress: { pct: 0, line: `Building ${t.title}`.slice(0, 140) } });
      this.status(t.laneId, `${lane.name}: building ${t.title}`, pct(finished, total));
      this.opts.emit?.({ type: "run", taskId: id, status: "doing" });
      const out = join(this.opts.outDir, id);
      mkdirSync(out, { recursive: true });
      let r: HarnessOutcome;
      try {
        // T-47: every check names its evidence ("demo: ..."), and the plan's mechanic flag reaches the gates (PR 70's party gaps).
        r = await this.opts.runner({
          gameDir: this.opts.gameDir, task: harnessTask(t), acceptance: harnessAcceptance(t.acceptance, t.evidence), out, taskId: id, laneId: t.laneId,
          ...(typeof t.mechanic === "boolean" ? { mechanic: t.mechanic } : {}),
        });
      } catch (e) {
        r = { status: "error", error: (e as Error).message };
      }
      if (r.paused) {
        // T-47 item 5: AI building is paused. The task waits (todo), it never fails; the host was told.
        this.parkedTasks.push(t);
        this.act("setTaskStatus", { taskId: id, status: "todo" });
        this.status(t.laneId, `${lane.name}: ${t.title} waits, AI building is paused`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "parked", detail: r.error });
        this.opts.onPaused?.(r);
        continue;
      }
      this.results.set(id, r);
      finished++;
      const gate = gateOf(r);
      const rec = this.opts.record?.(id, r);
      const extra = rec ? { ...(rec.changes?.length ? { changes: rec.changes } : {}), ...(rec.evidence ? { evidence: rec.evidence } : {}) } : {};
      if (r.status === "passed") {
        this.act("setTaskStatus", { taskId: id, status: "review", gate });
        this.act("setTaskStatus", { taskId: id, status: "done", gate, ...extra, progress: { pct: 100, line: "Done: passed build, playtest and review" } });
        this.status(t.laneId, `${lane.name}: ${t.title} done`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "done" });
      } else {
        failed.add(t.id);
        const why = r.failedGate ? `${r.failedGate} gate failed` : r.status.replace("_", " ");
        this.act("setTaskStatus", { taskId: id, status: "failed", gate, ...extra, progress: { pct: 100, line: `Not done: ${why}`.slice(0, 140) } });
        this.status(t.laneId, `${lane.name}: ${t.title} failed (${why})`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "failed", detail: r.failureReport ?? r.error ?? why });
      }
    }
  }

  private status(laneId: string, text: string, p: number): void {
    this.act("pushStatus", { agent: laneAgent(laneId), text: text.slice(0, 280), pct: p });
  }

  private act(action: string, input: unknown): void {
    const r = this.link.act(action, input);
    if (!r.ok) throw new Error(`${action} refused: ${r.error.code} ${r.error.message}`);
  }
}

const pct = (done: number, total: number) => Math.round((100 * done) / Math.max(1, total));
