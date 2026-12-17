// Mid-session join (T-32b, spec "Edge cases: Friend joins mid-session"): the
// new friend's buddy gives a 30-second catch-up from the Board (the pitch,
// the phase, who owns what, what is being built now) and offers an open lane
// or the playtester role. Built from the Board alone, no model call: it must
// be right, short and free.
import { DIRECTOR, type BoardState, type Card } from "@buildparty/protocol";

/** About 30 seconds read aloud at a relaxed 150 words a minute [guess at a comfortable pace]. */
export const CATCHUP_MAX_WORDS = 75;

export interface CatchUp {
  text: string;
  /** Lanes nobody directs (the Director builds them): the friend may take one. */
  openLanes: { id: string; name: string }[];
  /** Offer the playtester role (there is or will be a build to try). */
  playtester: boolean;
}

/** True when a friend joins a party that is already under way (not the host, not an empty lobby). */
export function isMidSession(s: BoardState, memberId: string): boolean {
  if (memberId === s.party.hostId) return false;
  if (s.party.phase !== "lobby") return true;
  return s.cards.length > 0;
}

const PHASE: Record<string, string> = {
  lobby: "we're still in the lobby, trading ideas",
  ideate: "we're picking an idea",
  realize: "we're deciding the look and who directs what",
  implement: "the studio is building it",
  play: "it's built and we're playing it",
};

const score = (c: Card) => Object.values(c.votes).reduce<number>((a, v) => a + v, 0);

/** The game the party is making: the winning (merged) pitch once ideate is done, else the top pitches. */
function pitchLine(s: BoardState): string | undefined {
  const pitches = s.cards.filter((c) => c.kind === "pitch" || c.kind === "merged");
  if (!pitches.length) return undefined;
  if (s.party.phase === "lobby" || s.party.phase === "ideate") {
    const top = [...pitches].sort((a, b) => score(b) - score(a)).slice(0, 2);
    return `Pitches so far: ${top.map((c) => `"${c.title}"`).join(" and ")}.`;
  }
  const merged = pitches.filter((c) => c.kind === "merged");
  const pool = merged.length ? merged : pitches;
  const win = [...pool].sort((a, b) => score(b) - score(a))[0];
  return `We're making "${win.title}": ${win.oneLine.replace(/[.!\s]+$/, "")}.`;
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function words(t: string): number {
  return t.split(/\s+/).filter(Boolean).length;
}

/** Cut a line to fit what is left of the word budget (whole words, ends with "…"). */
function fitWords(t: string, max: number): string {
  const w = t.split(/\s+/).filter(Boolean);
  return w.length <= max ? t : `${w.slice(0, Math.max(1, max)).join(" ")}…`;
}

export function catchUp(s: BoardState, memberId: string): CatchUp {
  const name = (id?: string) => (id === DIRECTOR ? "the Director" : s.members.find((m) => m.id === id)?.name);
  const parts: string[] = [];
  const pitch = pitchLine(s);
  if (pitch) parts.push(pitch);
  const here = s.members.filter((m) => m.id !== memberId && m.connected).map((m) => m.name);
  if (here.length) parts.push(`${list(here.slice(0, 5))} ${here.length > 1 ? "are" : "is"} here.`);
  parts.push(`Right now ${PHASE[s.party.phase] ?? "we're getting started"}.`);
  const owned = s.lanes.filter((l) => l.ownerId && l.ownerId !== DIRECTOR && l.ownerId !== memberId);
  if (owned.length) parts.push(`${list(owned.slice(0, 4).map((l) => `${name(l.ownerId)} has ${l.name}`))}.`);
  const doing = s.tasks.filter((t) => t.status === "doing" || t.status === "review");
  const done = s.tasks.filter((t) => t.status === "done").length;
  if (doing.length) parts.push(`Being built now: ${list(doing.slice(0, 2).map((t) => t.title))}.`);
  else if (s.tasks.length) parts.push(`${done} of ${s.tasks.length} tasks are done.`);
  const openLanes = s.party.phase === "lobby" || s.party.phase === "ideate" ? [] : s.lanes.filter((l) => !l.ownerId || l.ownerId === DIRECTOR).map((l) => ({ id: l.id, name: l.name }));
  const playtester = s.party.phase !== "lobby" && s.party.phase !== "ideate";
  let offer: string;
  if (openLanes.length && playtester) {
    offer = `Want in? Take an open lane (${list(openLanes.slice(0, 3).map((l) => l.name))}): say "take ${openLanes[0].name}". Or say "playtester" and you'll try each build first.`;
  } else if (playtester) {
    offer = `Every lane has someone. Say "playtester" and you'll try each build first and tell us what to fix.`;
  } else {
    offer = "Tell me an idea and I'll card it, or vote on the Board.";
  }
  // The offer always fits; the facts above it are cut to the word budget.
  const budget = CATCHUP_MAX_WORDS - words(offer) - 3;
  let facts = "";
  for (const p of parts) {
    const next = facts ? `${facts} ${p}` : p;
    if (words(next) > budget) {
      facts = facts || fitWords(p, budget);
      break;
    }
    facts = next;
  }
  return { text: `Quick catch-up: ${facts} ${offer}`, openLanes, playtester };
}

/** "take combat", "I'll take the UI lane", "claim audio": the lane asked for, or undefined. */
export function laneAsked(text: string, lanes: { id: string; name: string }[]): { id: string; name: string } | undefined {
  const t = text.toLowerCase();
  if (!/\b(take|claim|grab|want|do|pick|direct|join)\b/.test(t)) return undefined;
  return lanes.find((l) => t.includes(l.name.toLowerCase()) || t.includes(l.id.toLowerCase()));
}

export function wantsPlaytester(text: string): boolean {
  return /\bplay\s?-?tester\b|\bplaytest(ing)?\b|\btry (the |each )?builds?\b/i.test(text);
}
