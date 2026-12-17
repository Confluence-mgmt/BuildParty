// The one file that imports the harness and the gates (read-only: nothing in
// server/ is changed). T-34 moves server/harness into server/engines; when it
// lands, only these import paths change.
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { GodotChecks } from "../../../server/harness/src/checks.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker, type QueryFn } from "../../../server/harness/src/claude.ts";
import { runHarness, verdictPasses } from "../../../server/harness/src/harness.ts";
import type { GateInput, GateReport, GateRunner, HarnessResult } from "../../../server/harness/src/types.ts";
import { GatePipeline } from "../../../server/gates/src/pipeline.ts";
import { GodotPlaytester } from "../../../server/gates/src/playtest.ts";
import { ClaudeReviewer } from "../../../server/gates/src/reviewer.ts";
import type { Reviewer, ReviewerInput } from "../../../server/gates/src/types.ts";
import { REPO_ROOT } from "./paths.ts";

export { ClaudeReviewer, runHarness, verdictPasses };
export type { GateReport, HarnessResult, Reviewer, ReviewerInput };

/** Where an attempt's evidence bundle lives: next to its gates folder. */
export const bundleDirOf = (gatesOutDir: string) => join(dirname(gatesOutDir), "bundle");

/**
 * The read-only evidence hook: a reviewer that records exactly what the real
 * reviewer saw (task, acceptance, GameSoul, style bible, playtest and demo
 * text, error lines, the images copied into the bundle) and what it said, so
 * `worker-eval rejudge` can ask a new reviewer prompt about the same
 * evidence without running the worker again.
 */
export class RecordingReviewer implements Reviewer {
  /** Set by RecordingGates before each attempt's gates run. */
  bundleDir = "";
  constructor(private inner: Reviewer) {}

  async review(input: ReviewerInput) {
    const r = await this.inner.review(input);
    if (this.bundleDir) saveReviewerBundle(this.bundleDir, input, r.verdict, r.usage.costUsd);
    return r;
  }
}

export function saveReviewerBundle(dir: string, input: ReviewerInput, verdict: unknown, costUsd: number): void {
  const images = join(dir, "images");
  mkdirSync(images, { recursive: true });
  const shots = input.screenshots.map((p, i) => {
    const name = `${String(i + 1).padStart(2, "0")}-${basename(p)}`;
    if (existsSync(p)) cpSync(p, join(images, name));
    return `images/${name}`;
  });
  writeFileSync(join(dir, "reviewer-input.json"), JSON.stringify({ ...input, screenshots: shots }, null, 2) + "\n");
  writeFileSync(join(dir, "reviewer-verdict.json"), JSON.stringify({ verdict, costUsd, passes: verdictPasses(verdict as never, input.acceptance) }, null, 2) + "\n");
}

/** The gate pipeline, plus each attempt's gate report saved into its bundle. */
export class RecordingGates implements GateRunner {
  constructor(private inner: GatePipeline, private reviewer: RecordingReviewer) {}

  async run(input: GateInput): Promise<GateReport> {
    const dir = bundleDirOf(input.outDir);
    mkdirSync(dir, { recursive: true });
    this.reviewer.bundleDir = dir;
    const report = await this.inner.run(input);
    writeFileSync(join(dir, "gate-report.json"), JSON.stringify(report, null, 2) + "\n");
    return report;
  }
}

/** The Agent SDK's query, loaded from the harness's own dependencies. */
async function sdkQuery(): Promise<QueryFn> {
  const req = createRequire(join(REPO_ROOT, "server/harness/package.json"));
  const mod = await import(pathToFileURL(req.resolve("@anthropic-ai/claude-agent-sdk")).href);
  return mod.query as QueryFn;
}

export interface EngineOptions {
  /** Worker model override (default: the gameplay-programmer profile's, Sonnet). */
  model?: string;
  /** Worker effort override. */
  effort?: string;
  /** The build gate's mode: "check" (import, GUT, Web export) like the studio, or "import" (faster). */
  buildMode?: "check" | "import";
  allowUnisolated?: boolean;
}

/** The real studio harness with the real gates, the reviewer recorded. */
export async function realEngine(gameDir: string, o: EngineOptions) {
  const checks = new GodotChecks({ allowUnisolated: o.allowUnisolated, mode: o.buildMode ?? "check" });
  checks.prepare(gameDir, { templates: (o.buildMode ?? "check") === "check" });
  const reviewer = new RecordingReviewer(new ClaudeReviewer());
  const gates = new RecordingGates(new GatePipeline({ build: checks, playtest: new GodotPlaytester(checks), reviewer }), reviewer);
  let worker = new ClaudeWorker();
  if (o.model || o.effort) {
    const q = await sdkQuery();
    const wrapped = ((args: Parameters<QueryFn>[0]) =>
      q({ ...args, options: { ...args.options, ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort as never } : {}) } })) as QueryFn;
    worker = new ClaudeWorker(wrapped);
  }
  return { lead: new ClaudeLead(), worker, judge: new ClaudeJudge(), checks, gates };
}
