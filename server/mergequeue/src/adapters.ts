/**
 * Glue for the app server: the harness hands accepted changes to the queue
 * (HarnessOptions.submit), and the queue puts merges live with T-20's
 * LiveReload.
 */
import type { HarnessSubmit, Submission } from "../../harness/src/harness.ts";
import type { ReloadRequest, ReloadResult } from "../../livereload/src/livereload.ts";
import type { MergeQueue } from "./queue.ts";
import type { Change, LiveTarget, Outcome } from "./types.ts";

/** A lane's task, as the queue needs to know it. */
export interface LaneTask {
  taskId: string;
  laneId: string;
  ownerId?: string;
  kind: Change["kind"];
  title?: string;
}

/** The harness `submit` hook for one task run: base copies and queueing. */
export function harnessSubmit(queue: MergeQueue, t: LaneTask, onOutcome?: (o: Outcome) => void): HarnessSubmit {
  return {
    copyBase: (dest) => queue.copyLive(dest),
    async enqueue(s: Submission) {
      const files = new Map<string, Buffer | null>();
      for (const [f, d] of s.contents) files.set(f, d);
      for (const f of s.changes.deleted) files.set(f, null);
      const o = await queue.enqueue({
        id: t.taskId, laneId: t.laneId, ownerId: t.ownerId, kind: t.kind, title: t.title ?? s.task,
        acceptance: s.acceptance, baseVersion: s.baseVersion, files, base: s.baseContents,
        gated: { tree: s.tree, report: s.report },
      });
      onOutcome?.(o);
      switch (o.status) {
        case "merged":
          return { ok: true, merged: true };
        case "rework":
          return {
            ok: false, merged: false, retry: true, error: o.reason,
            feedback: `Your change passed its gates, but the live game moved on (${o.files.join(", ")} changed in ${o.newBase}). Redo it on the new version.`,
          };
        default:
          return { ok: false, merged: false, error: o.reason };
      }
    },
  };
}

/** The queue's live step through T-20 (one LiveReload.apply per merged version). */
export function liveReloadTarget(lr: { apply(req: ReloadRequest): Promise<ReloadResult>; version?(partyId: string): unknown }, partyId: string): LiveTarget {
  return {
    async apply(req) {
      // T-20b: no world for the party (lobby, stopped, never started): the
      // merge stands and the world starts with it next time.
      if (lr.version && lr.version(partyId) === undefined) return { ok: true, ms: 0 };
      // T-26: a version with one task's change names that task in the world's events.
      const taskId = req.changes.length === 1 ? req.changes[0]!.id : undefined;
      const r = await lr.apply({ partyId, gameDir: req.gameDir, version: req.version, who: req.who, task: req.task, ...(taskId ? { taskId } : {}) });
      return { ok: r.ok, error: r.error, ms: r.ms, lagging: r.lagging };
    },
  };
}
