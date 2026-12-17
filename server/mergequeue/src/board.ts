/**
 * Queue state as Board status lines (packages/protocol StatusLine: agent,
 * text, pct; the Board keeps the latest line per agent). One line for the
 * queue and one per queued task: position, ETA and the gate in progress.
 */
import type { Change, Outcome, QueueItemView, QueueView } from "./types.ts";

export interface BoardLine {
  agent: string;
  text: string;
  pct: number;
}

export const QUEUE_AGENT = "merge queue";
export const taskAgent = (taskId: string) => `queue:${taskId}`;

const GATE_PCT = { build: 20, playtest: 45, reviewer: 70, merge: 85 } as const;

export function eta(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return `${Math.round(ms / 60_000)} min`;
}

export function itemLine(v: QueueItemView): BoardLine {
  const where = `#${v.position} in the merge queue${v.kind === "callout" ? " (call-out fix)" : ""}`;
  const with_ = v.batch ? ` · together with ${v.batch.filter((t) => t !== v.taskId).join(", ")}` : "";
  switch (v.state) {
    case "gating":
      return { agent: taskAgent(v.taskId), text: `${where} · checking: ${v.gate ?? "build"} gate${with_} · live in ~${eta(v.etaMs)}`, pct: GATE_PCT[v.gate ?? "build"] };
    case "director":
      return { agent: taskAgent(v.taskId), text: `${where} · the Director is sorting out a clash with another lane`, pct: 10 };
    case "merging":
      return { agent: taskAgent(v.taskId), text: `${where} · merging${with_}`, pct: 85 };
    case "going-live":
      return { agent: taskAgent(v.taskId), text: `${where} · going into the live world${with_}`, pct: 95 };
    default:
      return { agent: taskAgent(v.taskId), text: `${where} · waiting · live in ~${eta(v.etaMs)}`, pct: 0 };
  }
}

export function boardLines(view: QueueView): BoardLine[] {
  const head: BoardLine = {
    agent: QUEUE_AGENT,
    text: `Live version ${view.liveVersion} · ${view.items.length ? `${view.items.length} queued` : "queue empty"} · ${view.merged} merged, ${view.rejected} not merged`,
    pct: view.items.length ? 50 : 100,
  };
  return [head, ...view.items.map(itemLine)];
}

/** The last line for a task when it leaves the queue. */
export function outcomeLine(c: Change, o: Outcome): BoardLine {
  const agent = taskAgent(c.id);
  switch (o.status) {
    case "merged":
      return { agent, text: `Live in version ${o.version}${o.batch.length > 1 ? ` (one update with ${o.batch.filter((t) => t !== c.id).join(", ")})` : ""}`, pct: 100 };
    case "rejected":
      return { agent, text: `Not merged: ${o.reason}`.slice(0, 280), pct: 100 };
    case "conflict-lost":
      return { agent, text: `Parked, not lost: ${o.reason}`.slice(0, 280), pct: 100 };
    case "rework":
      return { agent, text: `Back to the worker: ${o.reason}`.slice(0, 280), pct: 0 };
    default:
      return { agent, text: `Replaced by a newer change`, pct: 0 };
  }
}
