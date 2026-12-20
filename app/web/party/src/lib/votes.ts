import { useEffect, useState } from "react";
import { DIRECTOR, type BoardState, type Card, type VoteSession } from "@buildparty/protocol";

/** UI-3: the Board's three starter frames (spec 4.4). */
export type FrameId = "idea" | "world" | "rules";
export const FRAMES: { id: FrameId; title: string; hint: string }[] = [
  { id: "idea", title: "Game idea", hint: "Pitches and the Director's merges" },
  { id: "world", title: "World", hint: "Looks, places and vibes" },
  { id: "rules", title: "Rules", hint: "Add-ons, worries and how it plays" },
];

const WORLD_WORDS = /\b(world|look|style|map|level|cave|forest|city|island|art|colou?r|palette|music|sound|vibe)\b/i;

/**
 * Which frame a card sits in. Cards carry no frame, so it is read from the
 * card: pitches and merges are the game idea; style frames, vibe chips and
 * ideas about places or looks are the world; everything else (add-ons,
 * worries, the Director's overlap and conflict notes) is the rules.
 */
export function frameOf(card: Card): FrameId {
  if (card.kind === "pitch" || card.kind === "merged") return "idea";
  if (card.kind === "objection") return "rules";
  // UI-8: a pinned library asset is a look: the World frame.
  if (card.kind === "asset") return "world";
  if (card.imageUrl || card.id.startsWith("style-") || (card.links ?? []).some((l) => l.kind === "vibe" || l.kind === "image")) return "world";
  return WORLD_WORDS.test(`${card.title} ${card.oneLine}`) ? "world" : "rules";
}

/** The open vote session, if any (votes on its cards are hidden until the reveal). */
export function openSession(board: BoardState): VoteSession | undefined {
  return board.vote?.status === "open" ? board.vote : undefined;
}

/** The session this card is in, open or just revealed. */
export function sessionOf(board: BoardState, cardId: string): VoteSession | undefined {
  return board.vote?.options.includes(cardId) ? board.vote : undefined;
}

/** Revealed picks on a card, as the voters' member ids (one dot each). */
export function dotsOf(card: Card): string[] {
  return Object.entries(card.votes)
    .filter(([, v]) => v === 1)
    .map(([m]) => m);
}

/** My picks left in the open session. */
export function picksLeft(board: BoardState, me: string | undefined): number {
  const vs = openSession(board);
  if (!vs || !me) return 0;
  const used = board.cards.filter((c) => vs.options.includes(c.id) && c.votes[me] === 1).length;
  return Math.max(0, vs.perPerson - used);
}

/** Members who count for "N of M done": the connected ones. */
export function voters(board: BoardState): number {
  return Math.max(1, board.members.filter((m) => m.connected).length);
}

/** The winning card ids after a reveal (a crown each), or none. */
export function winners(board: BoardState): string[] {
  const r = board.vote?.status === "revealed" ? board.vote.result : undefined;
  return r?.kind === "winner" ? r.cardIds : [];
}

/** Agents' status lines on a card (UI-3: an agent working on a card shows on it). */
export function agentsOn(board: BoardState, cardId: string): { agent: string; text: string }[] {
  return board.status.filter((s) => s.cardIds?.includes(cardId)).map((s) => ({ agent: s.agent === DIRECTOR ? "Director" : s.agent, text: s.text }));
}

/** Now, ticking every second (for timers). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
