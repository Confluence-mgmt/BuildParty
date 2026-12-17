// Verifier validation (CI, dry, no models): every hidden verifier must pass
// on its task's reference solution and fail on the base game. A verifier that
// passes on the base proves nothing; one that fails on the reference would
// fail good work.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureFetched, prepareBase, prepareReference } from "./bases.ts";
import type { Base, Task } from "./tasks.ts";
import { verify, type VerifierResult } from "./verify.ts";

export interface Validation {
  id: string;
  ok: boolean;
  reason: string;
  base: VerifierResult;
  reference: VerifierResult;
}

export function judgeValidation(id: string, base: VerifierResult, reference: VerifierResult): Validation {
  const bad: string[] = [];
  if (base.pass) bad.push(`passes on the base game (${base.reason})`);
  if (!reference.pass) bad.push(`fails on the reference solution (${reference.reason})`);
  return { id, ok: bad.length === 0, reason: bad.length ? `verifier ${bad.join(" and ")}` : "fails on the base, passes on the reference", base, reference };
}

export async function validateTask(task: Task, bases: Record<string, Base>, outDir: string): Promise<Validation> {
  const dir = join(outDir, task.id);
  mkdirSync(dir, { recursive: true });
  const baseGame = prepareBase(task, bases, join(dir, "base/game"));
  const refGame = prepareReference(task, bases, join(dir, "reference/game"));
  const [b, r] = await Promise.all([verify(task, baseGame, join(dir, "base/out")), verify(task, refGame, join(dir, "reference/out"))]);
  return judgeValidation(task.id, b, r);
}

export async function validateSuite(tasks: Task[], bases: Record<string, Base>, outDir: string, log = (l: string) => console.log(l), jobs = 1): Promise<Validation[]> {
  const out: Validation[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await one(tasks[i]);
    }
  };
  // Bases with a fetched template are fetched once, before the workers start.
  for (const t of tasks) ensureFetched(bases[t.base]);
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, tasks.length)) }, worker));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "validation.json"), JSON.stringify(out, null, 2) + "\n");
  return out;

  async function one(t: Task): Promise<Validation> {
    let v: Validation;
    try {
      v = await validateTask(t, bases, outDir);
    } catch (e) {
      const none: VerifierResult = { pass: false, reason: (e as Error).message, passed: 0, failed: 0, results: [], exit: null, timedOut: false, errors: [], ms: 0 };
      v = { id: t.id, ok: false, reason: `could not run: ${(e as Error).message}`, base: none, reference: none };
    }
    log(`${v.ok ? "PASS" : "FAIL"} ${t.id}: ${v.reason} (base: ${v.base.reason}; reference: ${v.reference.reason})`);
    return v;
  }
}
