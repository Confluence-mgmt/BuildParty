import type { CSSProperties } from "react";
import { seatColour } from "../../lib/seatColour";

/** Inline style that sets --seat for one friend's colour (seat index; undefined = agent, muted). */
export function seatStyle(seatIndex: number | undefined, extra?: CSSProperties): CSSProperties {
  return { ...extra, ["--seat" as string]: seatIndex === undefined ? "var(--muted)" : seatColour(seatIndex) } as CSSProperties;
}

/** First letter for an avatar. */
export function initial(name: string): string {
  return (name.trim()[0] ?? "?").toUpperCase();
}
