import { initial, seatStyle } from "./seatStyle";

export interface ReadyCheckProps {
  people: { name: string; seatIndex?: number; ready: boolean }[];
}

/** UI-1: the ready-check row: each avatar ticks when that friend is in (visual shell; UI-4 adds behaviour). */
export function ReadyCheck({ people }: ReadyCheckProps) {
  const ready = people.filter((p) => p.ready).length;
  return (
    <div className="ready-check" role="group" aria-label="Ready check">
      <ul>
        {people.map((p, i) => (
          <li key={i} className={p.ready ? "ready" : "waiting"} style={seatStyle(p.seatIndex)} aria-label={p.ready ? `${p.name} is in` : `${p.name} is not in yet`}>
            <span className="seat-avatar" aria-hidden="true">
              {initial(p.name)}
            </span>
            <span className="ready-tick" aria-hidden="true">
              {p.ready ? "✓" : ""}
            </span>
          </li>
        ))}
      </ul>
      <span className="ready-count">
        {ready} of {people.length} ready
      </span>
    </div>
  );
}
