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

export const HARNESS_BIN = join(REPO_ROOT, "server/harness/bin/harness.mjs");

export interface HarnessCall {
  gameDir: string;
  /** The text passed to `harness run --task`. */
  task: string;
  acceptance: string[];
  out: string;
  taskId: string;
  laneId: string;
}

/** The parts of T-05's HarnessResult the adapter reads. */
export interface HarnessOutcome {
  status: "passed" | "failed" | "budget_exceeded" | "error";
  failedGate?: "build" | "playtest" | "reviewer" | "merge";
  attempts?: { gates?: { gate: string; ok: boolean; skipped?: boolean }[] }[];
  cost?: { usd: number };
  failureReport?: string;
  error?: string;
}

export type HarnessRunner = (call: HarnessCall) => Promise<HarnessOutcome>;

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
    return g;
  }
  if (r.status === "passed") return { build: "pass", playtest: "pass", reviewer: "pass" }; // harness checks + judge passed (no gates wired)
  if (r.failedGate && r.failedGate in g) g[r.failedGate as keyof Gate] = "fail";
  return g;
}

export const laneAgent = (laneId: string) => `lane:${laneId}`;

export class HarnessAdapter {
  private queued: PartyTask[] = [];
  private plan?: PartyPlan;
  results = new Map<string, HarnessOutcome>();

  constructor(
    private link: RealizeLink,
    private opts: { gameDir: string; outDir: string; runner: HarnessRunner; emit?: (e: RealizeEvent) => void },
  ) {}

  /** Queue every task of an approved plan; each lane gets a "queued" status line. */
  queue(plan: PartyPlan): string[] {
    if (!this.link.board().party.planApproved) throw new Error("the plan is not approved");
    this.plan = plan;
    this.queued = [...plan.tasks];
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

  /** Runs the queue in order. A task whose dependency failed is skipped (left todo). */
  async runAll(): Promise<void> {
    const plan = this.plan;
    if (!plan) return;
    const failed = new Set<string>();
    const total = plan.tasks.length;
    let finished = 0;
    while (this.queued.length) {
      const t = this.queued.shift()!;
      const id = boardTaskId(plan.revision, t.id);
      const lane = plan.lanes.find((l) => l.id === t.laneId)!;
      const blocker = t.dependsOn.find((d) => failed.has(d));
      if (blocker) {
        failed.add(t.id);
        this.status(t.laneId, `${t.title}: waiting, ${blocker} failed`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "skipped", detail: `${blocker} failed` });
        continue;
      }
      this.act("setTaskStatus", { taskId: id, status: "doing" });
      this.status(t.laneId, `${lane.name}: building ${t.title}`, pct(finished, total));
      this.opts.emit?.({ type: "run", taskId: id, status: "doing" });
      const out = join(this.opts.outDir, id);
      mkdirSync(out, { recursive: true });
      let r: HarnessOutcome;
      try {
        r = await this.opts.runner({ gameDir: this.opts.gameDir, task: harnessTask(t), acceptance: t.acceptance, out, taskId: id, laneId: t.laneId });
      } catch (e) {
        r = { status: "error", error: (e as Error).message };
      }
      this.results.set(id, r);
      finished++;
      const gate = gateOf(r);
      if (r.status === "passed") {
        this.act("setTaskStatus", { taskId: id, status: "review", gate });
        this.act("setTaskStatus", { taskId: id, status: "done", gate });
        this.status(t.laneId, `${lane.name}: ${t.title} done`, pct(finished, total));
        this.opts.emit?.({ type: "run", taskId: id, status: "done" });
      } else {
        failed.add(t.id);
        this.act("setTaskStatus", { taskId: id, status: "failed", gate });
        const why = r.failedGate ? `${r.failedGate} gate failed` : r.status.replace("_", " ");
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
