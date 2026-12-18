import { initial, seatStyle } from "./seatStyle";

export interface SeatProps {
  name: string;
  /** Seat index (0 to 5): picks the friend's colour. */
  index: number;
  /** The buddy's one-line status ("Pip is thinking…"). */
  status?: string;
  host?: boolean;
  you?: boolean;
  /** Connected now (default true). */
  online?: boolean;
  /** Avatar only (tablet rail, world HUD); the name stays in the accessible label. */
  compact?: boolean;
}

/** UI-1: one friend: avatar in their seat colour, name, badges and their buddy's status line. */
export function Seat({ name, index, status, host, you, online = true, compact }: SeatProps) {
  const avatar = (
    <span className={`seat-avatar${online ? "" : " away"}`} aria-hidden="true">
      {initial(name)}
    </span>
  );
  if (compact) {
    return (
      <div className="seat compact" data-testid="seat" style={seatStyle(index)} role="img" aria-label={`${name}${online ? "" : ", away"}`} title={name}>
        {avatar}
      </div>
    );
  }
  return (
    <div className="seat" data-testid="seat" style={seatStyle(index)}>
      {avatar}
      <span className="seat-text">
        <span className="seat-name">
          {name}
          {host && <span className="seat-badge">host</span>}
          {you && <span className="seat-badge">you</span>}
          {!online && <span className="seat-badge away">away</span>}
        </span>
        {status && <span className="seat-status">{status}</span>}
      </span>
    </div>
  );
}
