import { ChangesChip } from "./ChangesChip";
import { initial, seatStyle } from "./seatStyle";

export type LaneStatus = "queued" | "building" | "testing" | "ready";
const STATUS: Record<LaneStatus, string> = { queued: "Queued", building: "Building", testing: "Testing", ready: "Ready" };

export interface LaneCardProps {
  title: string;
  /** Owner's name; their seat picks the colour. */
  owner: string;
  seatIndex?: number;
  status: LaneStatus;
  /** One-line status ("Adding patrols", "Playtest bot passed ✓"). */
  detail?: string;
  /** 0 to 1. */
  progress?: number;
  /** Things changed so far; shows the ChangesChip. */
  changes?: number;
  onOpenChanges?: () => void;
  /** UI-9: nobody claimed the lane; it shows as open, not as the Director's. */
  open?: boolean;
}

/** UI-1: one build lane as a Kanban card (visual only; UI-4 renders T-47's lane state). */
export function LaneCard({ title, owner, seatIndex, status, detail, progress, changes, onOpenChanges, open }: LaneCardProps) {
  const pct = progress === undefined ? undefined : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return (
    <article className={`lane-card lane-${status}`} aria-label={title} style={seatStyle(seatIndex)}>
      <header>
        <span className="seat-avatar small" aria-hidden="true">
          {open ? "+" : initial(owner)}
        </span>
        <h3>{title}</h3>
        <span className={`lane-status lane-status-${status}`}>{STATUS[status]}</span>
      </header>
      <p className="lane-owner">{open ? "Open lane: the Director's worker builds it" : `${owner}'s buddy`}</p>
      {detail && <p className="lane-detail">{detail}</p>}
      {pct !== undefined && (
        <div className="lane-progress" role="progressbar" aria-label={`${title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      {changes !== undefined && changes > 0 && <ChangesChip count={changes} onOpen={onOpenChanges} />}
    </article>
  );
}
