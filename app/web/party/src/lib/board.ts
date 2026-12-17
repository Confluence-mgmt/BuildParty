import { DIRECTOR, PHASE_ORDER, type BoardState, type Card, type CardLink, type Phase } from "@buildparty/protocol";

export function memberName(board: BoardState, id: string | undefined): string {
  if (!id || id === DIRECTOR) return "Director";
  return board.members.find((m) => m.id === id)?.name ?? id;
}

/**
 * The references a person sees on a card: games, links and images.
 * Protocol 2 cards carry typed links; version 1 cards had free-text refs,
 * whose internal tags (card:, to:, vibe:) are not shown.
 */
export function shownLinks(card: Card): CardLink[] {
  const links: CardLink[] =
    card.links ??
    card.refs
      .filter((r) => !/^(card|to|vibe):/.test(r))
      .map((r) => (/^https?:\/\//i.test(r) ? { kind: "url", value: r } : { kind: "game", value: r }));
  return links.filter((l) => l.kind === "game" || l.kind === "url" || l.kind === "image");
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
