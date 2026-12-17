import { useId } from "react";
import type { BoardState, Callout } from "@buildparty/protocol";

const STATUS: Record<NonNullable<Callout["status"]>, string> = {
  confirming: "waiting for a yes",
  open: "being fixed",
  fixed: "fixed",
  dropped: "dropped",
  failed: "fix failed",
};

/**
 * T-21: the Board's call-outs from the live world, newest first: thumbnail
 * with the marker, who called it out, what they said, status, and a link to
 * the task it became. Dropped ones are left out.
 */
export function CalloutsPanel({ board, callouts }: { board: BoardState; callouts?: Callout[] }) {
  const id = useId();
  const shown = (callouts ?? []).filter((c) => c.status !== "dropped").slice().reverse();
  if (!shown.length) return null;
  const name = (memberId: string) => board.members.find((m) => m.id === memberId)?.name ?? "Someone";
  const lane = (laneId?: string) => board.lanes.find((l) => l.id === laneId)?.name;
  return (
    <section aria-labelledby={id} className="section callouts">
      <h2 id={id}>Call-outs</h2>
      <ul className="callout-list">
        {shown.map((c) => {
          const task = board.tasks.find((t) => t.id === c.taskId);
          const status = c.status ?? "confirming";
          return (
            <li key={c.id} className={`callout-item callout-${status}`} aria-labelledby={`${id}-${c.id}`}>
              {c.screenshotUrl ? (
                <span className="callout-thumb">
                  <img src={c.screenshotUrl} alt="" loading="lazy" />
                  {c.marker && <span className="callout-marker small" aria-hidden="true" style={{ left: `${c.marker.x * 100}%`, top: `${c.marker.y * 100}%` }} />}
                </span>
              ) : (
                <span className="callout-thumb empty" aria-hidden="true" />
              )}
              <span className="callout-body">
                <span id={`${id}-${c.id}`} className="callout-text">
                  <strong>{name(c.memberId)}</strong>
                  {c.objectId ? ` on ${c.objectId}` : ""}: {c.text}
                </span>
                <span className="callout-meta">
                  <span className={`task-status status-${status}`}>{STATUS[status]}</span>
                  {task ? (
                    <a href={`#task-${task.id}`}>
                      Task: {task.title}
                      {lane(task.laneId) ? ` (${lane(task.laneId)})` : ""}
                    </a>
                  ) : c.confirm ? (
                    <span className="callout-confirm">“{c.confirm}”</span>
                  ) : null}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
