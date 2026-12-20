/**
 * UI-4: the plan and build lanes as people see them, computed from the Board
 * (lanes, tasks with T-47's optional progress / changes / etaMin, gates).
 * Pure over the Board so the plan view, the Kanban and tests share one rule.
 */
import { DIRECTOR, type BoardState, type Task } from "@buildparty/protocol";
import { memberName } from "../../lib/board";
import { seatIndexOf } from "../../lib/seatColour";
import { aboutTime, buildMinutes, MINUTES_PER_TASK } from "../../lib/usage";
import type { LaneStatus } from "../ui";

/** Kanban columns, left to right (spec 4.7). */
export const COLUMNS: { id: LaneStatus; label: string }[] = [
  { id: "queued", label: "Queued" },
  { id: "building", label: "Building" },
  { id: "testing", label: "Testing" },
  { id: "ready", label: "Ready" },
];

export interface LaneView {
  id: string;
  name: string;
  /** The owner's name ("Director" for a lane nobody claimed). */
  owner: string;
  /** UI-9: nobody claimed it yet (the Director's worker builds it unless a friend claims it). */
  open: boolean;
  ownerId?: string;
  seatIndex?: number;
  /** The lane's one-line goal: its first task, or the lane name. */
  goal: string;
  /** Tasks in this plan (open or done, not the ones a revision retired). */
  tasks: Task[];
  column: LaneStatus;
  /** One plain line: what the lane's agent is doing. */
  detail: string;
  /** 0 to 1. */
  progress: number;
  /** Plain-language list behind the ChangesChip (the worker's diff summary, else what got done). */
  changes: string[];
  /** The playtest bot passed every task that reached testing. */
  playtestPassed: boolean;
  /** A task failed its checks and waits for another try. */
  failed: boolean;
}

/** A task's share of the work: done 1, testing most of the way, building by its progress. */
function share(t: Task): number {
  if (t.status === "done") return 1;
  if (t.status === "review") return 0.85;
  if (t.status === "doing") return Math.min(0.8, Math.max(0.1, (t.progress?.pct ?? 40) / 100) * 0.8);
  return 0;
}

/** The column a lane sits in: anything building, else testing, else waiting, else ready. */
export function laneColumn(tasks: Task[]): LaneStatus {
  const open = tasks.filter((t) => t.status !== "failed");
  if (tasks.some((t) => t.status === "doing" || t.status === "failed")) return "building";
  if (open.some((t) => t.status === "review")) return "testing";
  if (open.some((t) => t.status === "todo")) return open.some((t) => t.status === "done") ? "building" : "queued";
  return open.length ? "ready" : "queued";
}

function detailFor(column: LaneStatus, tasks: Task[]): string {
  const doing = tasks.find((t) => t.status === "doing");
  const testing = tasks.find((t) => t.status === "review");
  const failed = tasks.find((t) => t.status === "failed");
  const done = tasks.filter((t) => t.status === "done").length;
  switch (column) {
    case "building":
      if (doing) return doing.progress?.line ?? `Working on: ${doing.title}`;
      if (failed) return `Trying again: ${failed.title}`;
      return `${done} of ${tasks.length} done, next up: ${tasks.find((t) => t.status === "todo")?.title ?? "more"}`;
    case "testing":
      if (testing?.gate?.playtest === "pass") return "Playtest bot passed ✓, the reviewer is checking";
      return testing?.progress?.line ?? `Playtest bot is trying: ${testing?.title ?? "the change"}`;
    case "ready":
      return "Playtest bot passed ✓";
    default:
      return tasks.length === 1 ? "Waiting to start, 1 task" : `Waiting to start, ${tasks.length} tasks`;
  }
}

/**
 * Tasks that belong to the current plan. A revision retires the old plan's
 * todo tasks as failed (the Board has no delete): those only show while the
 * lane has nothing else, as "trying again".
 */
function currentTasks(board: BoardState, laneId: string): Task[] {
  const all = board.tasks.filter((t) => t.laneId === laneId);
  const live = all.filter((t) => t.status !== "failed");
  // A failed task is real (a gate said no) only once the plan is approved and work started.
  return board.party.planApproved ? all.filter((t) => t.status !== "failed" || t.gate) : live;
}

export function laneViews(board: BoardState): LaneView[] {
  const views: LaneView[] = [];
  for (const lane of board.lanes) {
    const tasks = currentTasks(board, lane.id);
    if (!tasks.length) continue;
    const column = laneColumn(tasks);
    const ownerId = lane.ownerId && lane.ownerId !== DIRECTOR ? lane.ownerId : undefined;
    const counted = tasks.filter((t) => t.status !== "failed");
    const changes = tasks.flatMap((t) => t.changes ?? []);
    views.push({
      id: lane.id,
      name: lane.name,
      owner: memberName(board, lane.ownerId),
      open: !ownerId,
      ...(ownerId ? { ownerId } : {}),
      seatIndex: seatIndexOf(board, ownerId),
      goal: tasks[0]!.title,
      tasks,
      column,
      detail: detailFor(column, tasks),
      progress: counted.length ? counted.reduce((a, t) => a + share(t), 0) / counted.length : 0,
      changes: changes.length ? changes.slice(0, 8) : tasks.filter((t) => t.status === "done").map((t) => `Done: ${t.title}`),
      playtestPassed: tasks.some((t) => t.gate?.playtest === "pass") && !tasks.some((t) => t.gate?.playtest === "fail"),
      failed: tasks.some((t) => t.status === "failed"),
    });
  }
  return views;
}

/**
 * How long the plan should take: lanes run side by side, so the longest lane.
 * Uses the harness's estimate (Task.etaMin) where it has one, else T-48's
 * heuristic (a few minutes a task). "about 10 minutes".
 */
export function planEta(lanes: LaneView[]): string | undefined {
  const open = lanes.map((l) => l.tasks.filter((t) => t.status !== "done" && t.status !== "failed"));
  const tasks = open.reduce((a, l) => a + l.length, 0);
  if (!tasks) return undefined;
  if (open.some((l) => l.some((t) => t.etaMin !== undefined))) {
    const longest = Math.max(...open.map((l) => l.reduce((a, t) => a + (t.etaMin ?? MINUTES_PER_TASK), 0)));
    return aboutTime(Math.max(2, Math.round(longest)));
  }
  return aboutTime(buildMinutes(tasks, open.filter((l) => l.length).length));
}
