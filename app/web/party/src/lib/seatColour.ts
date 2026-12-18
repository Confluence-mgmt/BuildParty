import type { BoardState } from "@buildparty/protocol";

/**
 * UI-1: one colour per friend, by seat index, used everywhere (avatar, buddy
 * bubbles, stickies, lane cards, world name tags). The values live in
 * styles.css as --p1..--p6; this list mirrors them for canvases and tests.
 */
export const SEAT_COLOURS = ["#FF7A6B", "#FFC23D", "#8BE04E", "#3DD6D0", "#FF72D2", "#5B9DFF"] as const;
export const SEAT_COLOUR_NAMES = ["coral", "amber", "lime", "cyan", "pink", "sky"] as const;

/** The CSS colour for a seat: var(--p1) for seat 0, wrapping after six. */
export function seatColour(index: number): string {
  const i = ((Math.trunc(index) % SEAT_COLOURS.length) + SEAT_COLOURS.length) % SEAT_COLOURS.length;
  return `var(--p${i + 1})`;
}

/** A member's seat: their place in the party (join order). Agents and unknown ids have none. */
export function seatIndexOf(board: BoardState | undefined, memberId: string | undefined): number | undefined {
  if (!board || !memberId) return undefined;
  const i = board.members.findIndex((m) => m.id === memberId);
  return i < 0 ? undefined : i;
}

/** The member's seat colour; agents (Director, Producer) use the muted ink. */
export function seatColourOf(board: BoardState | undefined, memberId: string | undefined): string {
  const i = seatIndexOf(board, memberId);
  return i === undefined ? "var(--muted)" : seatColour(i);
}
