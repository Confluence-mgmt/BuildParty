// T-54b failure memory (RS-4, research R6): .buildparty/attempts/<task>.json
// in the game. One record per attempt: id, the worker's hypothesis (its own
// summary of what it changed), an outcome label and the reason. The harness
// writes it after every attempt and reads it before the next one, so the
// next attempt and the next sprint start from what was already tried.
// Workers never see or change the file itself (workspace.ts IGNORED): they
// get its lines in their prompt.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AttemptRecord } from "./types.ts";

export const ATTEMPTS_DIR = ".buildparty/attempts";
/** Records kept per task (oldest dropped first). */
export const MAX_RECORDS = 20;
/** Records shown to a worker (newest). */
export const SHOWN = 6;

export type OutcomeLabel =
  | "passed" | "build_fail" | "demo_fail" | "playtest_fail" | "review_fail" | "self_check_fail"
  | "no_change" | "stopped" | "budget" | "queue_rework" | "queue_rejected";

export interface AttemptMemory {
  /** run id plus attempt number: "<run>#2". */
  id: string;
  at: string;
  hypothesis: string;
  outcome: OutcomeLabel;
  reason: string;
  /** Repair rounds: the attempt whose copy this one continued. */
  from?: string;
}

export interface TaskMemory {
  task: string;
  taskId?: string;
  attempts: AttemptMemory[];
}

/** The file name for a task: its plan id, else a hash of its text. */
export function taskKey(task: string, taskId?: string): string {
  if (taskId && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(taskId)) return taskId;
  return `t-${createHash("sha256").update(task.trim().toLowerCase()).digest("hex").slice(0, 12)}`;
}

export function memoryFile(dir: string, task: string, taskId?: string): string {
  return join(dir, `${taskKey(task, taskId)}.json`);
}

export function readMemory(file: string, task: string, taskId?: string): TaskMemory {
  const empty = { task, ...(taskId ? { taskId } : {}), attempts: [] };
  if (!existsSync(file)) return empty;
  try {
    const m = JSON.parse(readFileSync(file, "utf8")) as TaskMemory;
    if (!Array.isArray(m.attempts)) return empty;
    return { ...empty, attempts: m.attempts.filter((a) => a && typeof a.outcome === "string").slice(-MAX_RECORDS) };
  } catch {
    // A broken file is not worth failing a task over: start a fresh memory.
    return empty;
  }
}

export function appendMemory(file: string, mem: TaskMemory, rec: AttemptMemory): TaskMemory {
  const next = { ...mem, attempts: [...mem.attempts, rec].slice(-MAX_RECORDS) };
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n");
  renameSync(tmp, file);
  return next;
}

/** The outcome label of an attempt (RS-4's build_fail, demo_fail, review_fail, plus the harness's other outcomes). */
export function outcomeLabel(rec: AttemptRecord, demoFailed = false): OutcomeLabel {
  switch (rec.outcome) {
    case "passed": return "passed";
    case "checks_failed": return "build_fail";
    case "playtest_failed": return demoFailed ? "demo_fail" : "playtest_fail";
    case "judge_failed": return "review_fail";
    case "self_check_failed": return "self_check_fail";
    case "no_changes": return "no_change";
    case "worker_stopped": return "stopped";
    case "budget_exceeded": return "budget";
    case "queue_rework": return "queue_rework";
    case "queue_rejected": return "queue_rejected";
  }
}

/** What the next worker reads: the newest records, one line each. */
export function formatMemory(mem: TaskMemory): string {
  const shown = mem.attempts.slice(-SHOWN);
  if (!shown.length) return "";
  const lines = shown.map((a) => {
    const hyp = a.hypothesis ? ` Tried: ${oneLine(a.hypothesis, 220)}` : "";
    return `- ${a.id} ${a.outcome}: ${oneLine(a.reason, 260)}${hyp}`;
  });
  const older = mem.attempts.length - shown.length;
  return [
    `Earlier attempts at this task (newest last${older > 0 ? `; ${older} older not shown` : ""}). Do not repeat what failed:`,
    ...lines,
  ].join("\n");
}

function oneLine(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
