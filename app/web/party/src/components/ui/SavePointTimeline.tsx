import { seatStyle } from "./seatStyle";

export interface SavePoint {
  version: number;
  /** What changed, in plain words ("Jumps higher"). */
  label: string;
  by: string;
  seatIndex?: number;
  /** "8 min ago". */
  ago: string;
  /** UI-5: this save point's own play link (T-16's frozen build). */
  href?: string;
}

export interface SavePointTimelineProps {
  points: SavePoint[];
  /** The version the game is on now. */
  current: number;
  /** Rewind to a save point (UI-5 asks to confirm first). */
  onRewind?: (version: number) => void;
}

/** UI-1: save points, not versions (spec 1.8). Newest first. Visual only: UI-5 wires rewind. */
export function SavePointTimeline({ points, current, onRewind }: SavePointTimelineProps) {
  const sorted = [...points].sort((a, b) => b.version - a.version);
  return (
    <ol className="save-points" aria-label="Save points">
      {sorted.map((p) => (
        <li key={p.version} style={seatStyle(p.seatIndex)} aria-current={p.version === current ? "true" : undefined}>
          <span className="save-point-dot" aria-hidden="true" />
          <span className="save-point-text">
            v{p.version} · {p.label} · {p.by} · {p.ago}
          </span>
          {p.href && (
            <a className="save-point-play" href={p.href} target="_blank" rel="noopener" data-testid={`save-play-${p.version}`}>
              Play v{p.version}
            </a>
          )}
          {p.version === current ? (
            <span className="save-point-now">Now</span>
          ) : (
            onRewind && (
              <button type="button" className="secondary" data-testid={`rewind-${p.version}`} onClick={() => onRewind(p.version)}>
                Rewind here
              </button>
            )
          )}
        </li>
      ))}
    </ol>
  );
}
