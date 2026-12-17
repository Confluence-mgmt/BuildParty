import { DIRECTOR, PHASE_ORDER, type BoardState, type Card, type Phase } from "@buildparty/protocol";

export function memberName(board: BoardState, id: string | undefined): string {
  if (!id || id === DIRECTOR) return "Director";
  return board.members.find((m) => m.id === id)?.name ?? id;
}

export function score(card: Card): number {
  return Object.values(card.votes).reduce<number>((a, b) => a + b, 0);
}

/** Host always steers; in leader mode the leader does too (same rule as packages/board). */
export function canSteer(board: BoardState, me: string | undefined): boolean {
  if (!me) return false;
  return me === board.party.hostId || (board.party.mode === "leader" && me === board.party.leaderId);
}

/** The forward move from each phase; play starts the next sprint at ideate. */
export function nextPhase(phase: Phase): Phase {
  const i = PHASE_ORDER.indexOf(phase);
  return PHASE_ORDER[i + 1] ?? "ideate";
}
