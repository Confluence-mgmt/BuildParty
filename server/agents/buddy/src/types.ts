// Shapes the buddy shares with the party server (T-10) and the wiring (T-15).
import { boardView, type ActionResult, type BoardEvent } from "@buildparty/board";
import type { BoardState, CardLink } from "@buildparty/protocol";

export type { ActionResult, BoardEvent, BoardState };

/** Card kinds a buddy may post. Merged cards belong to the Director (T-13). */
export type BuddyCardKind = "pitch" | "idea" | "objection";

export interface BuddyCardInput {
  authorId: string;
  kind: BuddyCardKind;
  title: string;
  oneLine: string;
  /** Typed links (protocol 2): the card this reacts to, the leader it is for. */
  links: CardLink[];
}

/**
 * The only Board actions a buddy emits. Each maps one to one onto a
 * packages/board action (`addCard`, `vote`), so the server can run it through
 * the same validation as a client message.
 */
export type BuddyAction =
  | { type: "addCard"; input: BuddyCardInput }
  | { type: "vote"; input: { memberId: string; cardId: string; value: 1 | -1 } }
  /** T-32b: a friend who joined mid-session takes an open lane (realize's claim when there is a plan). */
  | { type: "claimLane"; input: { memberId: string; laneId: string } };

/** What the buddy needs from the party server. T-15 implements it on the PartyRoom. */
export interface BoardPort {
  /** The current Board. */
  state(): BoardState;
  /** Run one action through packages/board and broadcast it. */
  apply(action: BuddyAction): ActionResult | Promise<ActionResult>;
  /** Send a `buddy-say` message to this member only; `choices` (UI-2) become quick-reply chips. */
  say(memberId: string, buddyName: string, text: string, choices?: string[]): void | Promise<void>;
}

/**
 * T-10's room handle for agents (server/app/src/buddy.ts on T-10's branch; T-10
 * had not merged when T-12 started, so the shape is copied here and T-15 swaps
 * the import). `act` runs a named packages/board action as an agent; accepted
 * results are saved and broadcast.
 */
export interface PartyLink {
  partyId: string;
  /** A copy of the Board. */
  board(): BoardState;
  /** `buddy-say` to that member's own connections only; `choices` (UI-2) become quick-reply chips. */
  say(memberId: string, text: string, choices?: string[]): void;
  act(action: string, input: unknown): ActionResult;
}

/**
 * The T-10 buddy hook, same shape as T-10's `BuddyGateway`. One gateway per
 * party room, made by a factory `(partyId) => BuddyGateway`.
 */
export interface BuddyGateway {
  /** The room hands the gateway its link once, before any member event. */
  attach(link: PartyLink): void;
  /** A member joined or rejoined: their buddy greets them (welcome back on a rejoin). */
  onMemberJoined(memberId: string): void | Promise<void>;
  /** The member typed to their buddy (`chat-to-buddy`), after rate limiting. */
  onChat(memberId: string, text: string): void | Promise<void>;
  /** Make this member's buddy say something (server-originated text). */
  say(memberId: string, text: string): void;
  close?(): void | Promise<void>;
}

/** A BoardPort over T-10's PartyLink. */
export function portFromLink(link: PartyLink): BoardPort {
  return {
    // UI-3: while a vote is open, buddies see no one's picks (not even their own friend's), so no narration leaks them.
    state: () => boardView(link.board()),
    apply: (a) => link.act(a.type, a.input),
    say: (memberId, _buddyName, text, choices) => (choices ? link.say(memberId, text, choices) : link.say(memberId, text)),
  };
}

/** A server notice the buddy should explain in plain words. */
export interface NoticeInput {
  level?: "info" | "warn" | "error";
  code?: string;
  text: string;
}
