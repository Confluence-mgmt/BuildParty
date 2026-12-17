// A buddy's short memory: a running summary plus the last N turns, and the
// conversation state, kept per member behind a storage interface. The party
// server (T-10/T-15) gives it a SQLite-backed store; tests and dev use memory.
import type { FlowState } from "../../../flow/src/engine.ts";
import type { CardLink } from "@buildparty/protocol";
import type { BuddyCardKind } from "./types.ts";

export interface Turn {
  who: "friend" | "buddy";
  text: string;
}

export type Stage =
  | "new" // not greeted yet
  | "warmup" // greeted, waiting for the warm-up answer
  | "interview" // the T-06 ideate steps
  | "consent" // a draft card is shown, waiting for "May I post this?"
  | "editing" // the friend said no: waiting for what to change
  | "reaction" // relayed someone's card, waiting for a quick reaction
  | "collect" // leader mode, non-leader: collecting add-ons and worries
  | "offer" // T-32b: joined mid-session, offered an open lane or the playtester role
  | "scope" // T-32b: the Producer flagged a request as scope creep; waiting for smaller / later
  | "idle";

/** A card the buddy has drafted but not posted. Never posted without a yes. */
export interface Draft {
  kind: BuddyCardKind;
  title: string;
  oneLine: string;
  /** Typed links (protocol 2). Optional: drafts saved before T-15 have none. */
  links?: CardLink[];
  /** What happens after it is posted or dropped. */
  then: "idle" | "collect";
  /** Why we draft it: shapes the wording of the ask. */
  purpose: "pitch" | "addon" | "objection" | "idea";
  /** The card this reacts to, for add-ons and objections. */
  aboutTitle?: string;
  /** The version before the last edit, for "undo" / "go back". */
  prev?: { title: string; oneLine: string };
  /** The version first shown to the friend, for "the original". */
  original?: { title: string; oneLine: string };
}

export interface Relay {
  cardId: string;
  authorName: string;
  title: string;
  oneLine: string;
  kind: string;
}

export interface BuddyData {
  stage: Stage;
  flow?: FlowState;
  draft?: Draft;
  /** Cards from others waiting to be relayed when the friend is free. */
  queue: Relay[];
  /** The card being reacted to (stage "reaction"). */
  reactingTo?: Relay & { then: "idle" | "collect" };
  /** Ids of cards this buddy posted. */
  posted: string[];
  /** A new line the friend wrote while editing, waiting for "use this as the new line?". */
  proposed?: string;
  /** The last pitch the friend dropped, so "bring my pitch back" can restore it. */
  dropped?: Draft;
  /** How many times the friend has been asked the current consent question. */
  asks: number;
  /** T-16: the classifier was unsure once and the buddy re-asked in simpler words. */
  simpler?: boolean;
  /** T-32b: the friend took the playtester role (joined mid-session). */
  role?: "playtester";
  /** T-32b: a request the Producer flagged as scope creep, waiting for the friend's choice. */
  scope?: { ask: string; items: string[]; smaller: string; scope: string };
}

export interface BuddyRecord {
  memberId: string;
  /** Key facts that outlive the turn window, oldest first. */
  summary: string[];
  turns: Turn[];
  data: BuddyData;
  spentUsd: number;
}

export interface MemoryStore {
  load(memberId: string): Promise<BuddyRecord | undefined>;
  save(record: BuddyRecord): Promise<void>;
}

/** Stub store until T-15 wires the party server's SQLite. Copies on the way in and out. */
export class InMemoryStore implements MemoryStore {
  readonly records = new Map<string, BuddyRecord>();
  async load(memberId: string): Promise<BuddyRecord | undefined> {
    const r = this.records.get(memberId);
    return r ? structuredClone(r) : undefined;
  }
  async save(record: BuddyRecord): Promise<void> {
    this.records.set(record.memberId, structuredClone(record));
  }
}

export const DEFAULT_MAX_TURNS = 12;
const MAX_SUMMARY = 20;
const MAX_TURN_TEXT = 600;

export function newRecord(memberId: string): BuddyRecord {
  return { memberId, summary: [], turns: [], data: { stage: "new", queue: [], posted: [], asks: 0 }, spentUsd: 0 };
}

/** Add a turn; turns past the window are dropped (key facts live in the summary). */
export function addTurn(rec: BuddyRecord, turn: Turn, maxTurns = DEFAULT_MAX_TURNS): void {
  rec.turns.push({ who: turn.who, text: turn.text.slice(0, MAX_TURN_TEXT) });
  if (rec.turns.length > maxTurns) rec.turns.splice(0, rec.turns.length - maxTurns);
}

/** Remember a key fact (posted a card, voted, the friend's pitch). Oldest facts fall off. */
export function note(rec: BuddyRecord, fact: string): void {
  rec.summary.push(fact.slice(0, 200));
  if (rec.summary.length > MAX_SUMMARY) rec.summary.splice(0, rec.summary.length - MAX_SUMMARY);
}
