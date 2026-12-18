// Fake roles for tests and `harness run --fake`: no model calls, no API key.
// A FakeWorker runs a script against its copy through the same tool guard the
// real worker gets, so guard behaviour is exercised end to end.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { makeWorkerGuard } from "./guard.ts";
import type {
  CheckResult, CheckRunner, JudgeAgent, JudgeInput, LeadAgent, LeadInput, Plan, Usage, Verdict, WorkerAgent, WorkerInput, WorkerOutput,
} from "./types.ts";

export class FakeLead implements LeadAgent {
  calls: LeadInput[] = [];
  constructor(private planFor: (i: LeadInput) => Plan = defaultPlan, private usage: Usage = { costUsd: 0.05, turns: 2 }) {}
  async plan(input: LeadInput) {
    this.calls.push(input);
    return { plan: this.planFor(input), usage: this.usage };
  }
}

export function defaultPlan(i: LeadInput): Plan {
  return {
    summary: `Do: ${i.task}`,
    steps: ["Edit the player script."],
    acceptance: i.acceptance?.length ? [...i.acceptance] : [`The game shows: ${i.task}`],
  };
}

/** Tools a fake worker script can call. Each call goes through the worker guard. */
export interface FakeTools {
  read(path: string): string;
  write(path: string, content: string): void;
  edit(path: string, from: string, to: string): void;
  /** Calls the guard for any tool name (e.g. "Bash") and throws if denied. */
  use(tool: string, input: Record<string, unknown>): void;
}

export type FakeStep = (tools: FakeTools, input: WorkerInput) => Partial<WorkerOutput> | void | Promise<Partial<WorkerOutput> | void>;

export class GuardError extends Error {}

export class FakeWorker implements WorkerAgent {
  calls: WorkerInput[] = [];
  denied: string[] = [];
  /** T-54b: with selfChecks the harness hands this worker the self-check tools (input.selfCheck) and enforces the finish rule. */
  readonly selfChecks: boolean;
  /** One step per attempt; the last step repeats. */
  constructor(private steps: FakeStep[], private usage: Usage = { costUsd: 0.2, turns: 5 }, opts: { selfChecks?: boolean } = {}) {
    this.selfChecks = opts.selfChecks ?? false;
  }

  async run(input: WorkerInput): Promise<WorkerOutput> {
    this.calls.push(input);
    const guard = makeWorkerGuard(input.copyDir, input.readRoots ?? []);
    const abs = (p: string) => (isAbsolute(p) ? p : resolve(input.copyDir, p));
    const check = (tool: string, inp: Record<string, unknown>) => {
      const d = guard(tool, inp);
      if (!d.allow) {
        this.denied.push(d.reason);
        throw new GuardError(d.reason);
      }
    };
    const tools: FakeTools = {
      read: (p) => {
        check("Read", { file_path: abs(p) });
        return readFileSync(abs(p), "utf8");
      },
      write: (p, c) => {
        check("Write", { file_path: abs(p) });
        mkdirSync(dirname(abs(p)), { recursive: true });
        writeFileSync(abs(p), c);
      },
      edit: (p, from, to) => {
        check("Edit", { file_path: abs(p) });
        const s = readFileSync(abs(p), "utf8");
        if (!s.includes(from)) throw new Error(`edit: ${from} not found in ${p}`);
        writeFileSync(abs(p), s.replace(from, to));
      },
      use: (t, i) => check(t, i),
    };
    const step = this.steps[Math.min(input.attempt - 1, this.steps.length - 1)];
    try {
      const r = (await step(tools, input)) ?? {};
      return { usage: r.usage ?? this.usage, stop: r.stop ?? "done", summary: r.summary ?? "fake worker done" };
    } catch (e) {
      if (e instanceof GuardError) return { usage: this.usage, stop: "done", summary: `blocked: ${e.message}` };
      throw e;
    }
  }
}

export class FakeJudge implements JudgeAgent {
  calls: JudgeInput[] = [];
  constructor(private decide: (i: JudgeInput) => boolean | Verdict = () => true, private usage: Usage = { costUsd: 0.1, turns: 1 }) {}
  async judge(input: JudgeInput) {
    this.calls.push(input);
    const d = this.decide(input);
    const verdict: Verdict =
      typeof d === "boolean"
        ? {
            pass: d,
            score: d ? 9 : 2,
            reasons: [d ? "Looks right." : "Does not match the task."],
            criteria: input.acceptance.map((c) => ({ criterion: c, pass: d, reason: d ? "seen" : "not seen" })),
          }
        : d;
    return { verdict, usage: this.usage };
  }
}

/** Checks that pass unless `fails(copyDir)` says otherwise; writes a 1x1 PNG as the screenshot. */
export class FakeChecks implements CheckRunner {
  calls: string[] = [];
  constructor(private fails: (copyDir: string) => string | undefined = () => undefined) {}
  async run(copyDir: string, outDir: string): Promise<CheckResult> {
    this.calls.push(copyDir);
    mkdirSync(outDir, { recursive: true });
    const logPath = resolve(outDir, "checks.log");
    const failed = this.fails(copyDir);
    const shot = resolve(outDir, "screenshot.png");
    if (!failed) writeFileSync(shot, Buffer.from(PNG_1PX, "base64"));
    writeFileSync(logPath, failed ? `FAIL ${failed}\n` : "PASS import.sh\nPASS test.sh\nPASS export-web.sh\nPASS screenshot.sh\n");
    const steps = ["import", "test", "export-web", "screenshot"].map((name) => ({ name, ok: name !== failed }));
    return { ok: !failed, steps, screenshot: failed ? undefined : shot, logPath, logTail: readFileSync(logPath, "utf8"), durationMs: 1 };
  }
}

export const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

export function fileExists(p: string): boolean {
  return existsSync(p);
}
