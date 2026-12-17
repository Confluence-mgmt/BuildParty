// T-54c: stored evidence bundles and re-judging them. A bundle is a folder
// with bundle.json (the VerdictInput fields, frame files relative to the
// folder, and the hidden verifier's label) and optionally judge.json (a
// recorded reviewer reply, for dry replays). T-54's `make reviewer-rejudge`
// calls `rejudge` with the real `ClaudeJudge`; tests use `RecordedJudge`.
// Format: docs/features/gates.md "Evidence bundles".
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { Usage } from "../../harness/src/types.ts";
import { decide, JudgeSchema, type CodeFirstVerdict, type Judge, type JudgeOutput, type JudgeRequest, type VerdictInput } from "./verdict.ts";

const Criterion = z.union([z.string(), z.object({ text: z.string(), tier: z.enum(["must", "should"]).optional(), evidence: z.array(z.string()).optional() })]);

export const BundleSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  task: z.string(),
  acceptance: z.array(Criterion).min(1),
  gameSoul: z.string().optional(),
  styleBible: z.string().optional(),
  frames: z.array(z.object({ file: z.string(), label: z.string(), source: z.enum(["demo", "play", "sheet", "first-screen"]) })),
  demo: z.object({ results: z.array(z.object({ label: z.string(), ok: z.boolean(), detail: z.string() })) }).optional(),
  mutant: z.object({ baseAllPass: z.boolean(), handsOffSame: z.boolean(), detail: z.string().optional() }).optional(),
  probes: z.array(z.object({ action: z.string(), detail: z.string() })).optional(),
  findings: z.array(z.string()).optional(),
  errors: z.array(z.string()),
  /** The hidden verifier's result: did the change really do the task? */
  label: z.object({ verifier: z.boolean(), why: z.string().optional() }).optional(),
});
export type Bundle = z.infer<typeof BundleSchema>;

export interface LoadedBundle {
  dir: string;
  bundle: Bundle;
  input: VerdictInput;
  recorded?: JudgeOutput;
}

export function loadBundle(dir: string): LoadedBundle {
  const bundle = BundleSchema.parse(JSON.parse(readFileSync(join(dir, "bundle.json"), "utf8")));
  const frames = bundle.frames.map((f) => {
    const path = resolve(dir, f.file);
    const root = realpathSync(dir);
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!path.startsWith(resolve(dir) + "/") || (existsSync(path) && !real.startsWith(root + "/"))) throw new Error(`bundle ${bundle.id}: frame ${f.file} is outside the bundle`);
    return { path, label: f.label, source: f.source };
  });
  const { label: _l, version: _v, id: _i, frames: _f, ...rest } = bundle;
  const judgeFile = join(dir, "judge.json");
  return {
    dir, bundle, input: { ...rest, frames },
    recorded: existsSync(judgeFile) ? JudgeSchema.parse(JSON.parse(readFileSync(judgeFile, "utf8"))) : undefined,
  };
}

/** Every bundle folder under `root` (a folder holding bundle.json is one bundle). */
export function findBundles(root: string): string[] {
  if (existsSync(join(root, "bundle.json"))) return [root];
  return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)).flatMap((d) => findBundles(join(root, d.name)));
}

/** Replays each bundle's recorded reviewer reply: no model call. */
export class RecordedJudge implements Judge {
  calls: JudgeRequest[] = [];
  constructor(private reply: (req: JudgeRequest) => JudgeOutput) {}
  async judge(req: JudgeRequest): Promise<{ output: JudgeOutput; usage: Usage }> {
    this.calls.push(req);
    return { output: this.reply(req), usage: { costUsd: 0, turns: 1 } };
  }
}

export interface RejudgeRow {
  id: string;
  pass: boolean;
  verifier?: boolean;
  decidedBy: CodeFirstVerdict["decidedBy"];
  costUsd: number;
  reasons: string[];
  notes: string[];
}

export interface RejudgeReport {
  rows: RejudgeRow[];
  /** Of the changes the gate passed, the share the hidden verifier also passed. */
  precision: number;
  /** Of the changes the verifier passed, the share the gate passed. */
  recall: number;
  costUsd: number;
  judged: number;
}

/** Re-judge stored bundles with a judge; `judgeFor` picks one per bundle (a recorded reply, or the real reviewer). */
export async function rejudge(dirs: string[], judgeFor: (b: LoadedBundle) => Judge): Promise<RejudgeReport> {
  const rows: RejudgeRow[] = [];
  for (const dir of dirs) {
    const b = loadBundle(dir);
    const v = await decide(b.input, judgeFor(b));
    rows.push({ id: b.bundle.id, pass: v.pass, verifier: b.bundle.label?.verifier, decidedBy: v.decidedBy, costUsd: v.usage.costUsd, reasons: v.reasons, notes: v.notes });
  }
  const labelled = rows.filter((r) => r.verifier !== undefined);
  const tp = labelled.filter((r) => r.pass && r.verifier).length;
  const fp = labelled.filter((r) => r.pass && !r.verifier).length;
  const fn = labelled.filter((r) => !r.pass && r.verifier).length;
  return {
    rows,
    precision: tp + fp ? tp / (tp + fp) : 1,
    recall: tp + fn ? tp / (tp + fn) : 1,
    costUsd: rows.reduce((s, r) => s + r.costUsd, 0),
    judged: rows.filter((r) => r.decidedBy === "reviewer").length,
  };
}

/** A judge that replays a bundle's judge.json, failing loudly when there is none. */
export function recordedJudgeFor(b: LoadedBundle): RecordedJudge {
  return new RecordedJudge(() => {
    if (!b.recorded) throw new Error(`bundle ${b.bundle.id} has no judge.json`);
    return b.recorded;
  });
}
