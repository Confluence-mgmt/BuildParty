// A party on the real packages/board logic, with a fake port that records
// every Board action the buddies emit and every line they say.
import { addCard, applyClientMessage, claimLane, createBoard, join, vote, type ActionResult, type BoardEvent } from "@buildparty/board";
import type { BoardState } from "@buildparty/protocol";
import { BuddyHub, type HubOptions } from "../src/hub.ts";
import type { BoardPort, BuddyAction } from "../src/types.ts";

export interface Said {
  memberId: string;
  buddyName: string;
  text: string;
  /** UI-2: quick-reply chips sent with the line. */
  choices?: string[];
}

export class TestParty implements BoardPort {
  board: BoardState;
  actions: { action: BuddyAction; ok: boolean }[] = [];
  said: Said[] = [];
  hub: BuddyHub;
  private pending = 0;

  constructor(members: { id: string; name: string }[], hub: Omit<HubOptions, "port"> = {}) {
    let r = createBoard({ partyId: "p1", host: members[0], budgetUsd: 5 });
    for (const m of members.slice(1)) r = must(join(must(r).state, m));
    this.board = must(r).state;
    this.hub = new BuddyHub({ ...hub, port: this });
  }

  // ---------------------------------------------------------------- BoardPort

  state(): BoardState {
    return this.board;
  }

  apply(action: BuddyAction): ActionResult {
    const r = action.type === "addCard" ? addCard(this.board, action.input) : action.type === "claimLane" ? claimLane(this.board, action.input) : vote(this.board, action.input);
    this.actions.push({ action, ok: r.ok });
    if (r.ok) this.commit(r.state, r.events);
    return r;
  }

  say(memberId: string, buddyName: string, text: string, choices?: string[]): void {
    this.said.push({ memberId, buddyName, text, ...(choices ? { choices } : {}) });
  }

  // ---------------------------------------------------------------- test controls

  /** New state plus events dispatched to the hub after the current call (like the server's broadcast). */
  private commit(state: BoardState, events: BoardEvent[]): void {
    this.board = state;
    this.pending++;
    setImmediate(() => {
      void this.hub.onBoardEvents(events).finally(() => this.pending--);
    });
  }

  /** A client message from a member (set-mode, start-phase...) through the real Board. */
  client(memberId: string, msg: Record<string, unknown>): ActionResult {
    const r = applyClientMessage(this.board, memberId, { v: 1, ...msg });
    if (r.ok) this.commit(r.state, r.events);
    return r;
  }

  /** Another member posts a card directly (as if their buddy had their yes). */
  postAs(authorId: string, title: string, oneLine: string, kind: "pitch" | "idea" = "pitch"): string {
    const r = must(addCard(this.board, { authorId, kind, title, oneLine }));
    this.commit(r.state, r.events);
    const e = r.events.find((x) => x.type === "card-added");
    return e && e.type === "card-added" ? e.cardId : "";
  }

  async join(memberId: string): Promise<void> {
    await this.hub.onMemberJoined(memberId);
    await this.settle();
  }

  async chat(memberId: string, ...lines: string[]): Promise<void> {
    for (const l of lines) {
      await this.hub.onChat(memberId, l);
      await this.settle();
    }
  }

  async settle(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setImmediate(r));
      await this.hub.idle();
      if (this.pending === 0) return;
    }
    throw new Error("party did not settle");
  }

  /** What one member's buddy said, oldest first. */
  linesFor(memberId: string): string[] {
    return this.said.filter((s) => s.memberId === memberId).map((s) => s.text);
  }
  /** UI-2: the chips sent with one member's newest line. */
  lastChoices(memberId: string): string[] | undefined {
    return this.said.filter((s) => s.memberId === memberId).at(-1)?.choices;
  }
  last(memberId: string): string {
    const l = this.linesFor(memberId);
    return l[l.length - 1] ?? "";
  }
  cardsBy(memberId: string) {
    return this.board.cards.filter((c) => c.authorId === memberId);
  }
  posts(memberId?: string) {
    return this.actions.filter((a) => a.action.type === "addCard" && (!memberId || a.action.input.authorId === memberId));
  }
  votes(memberId?: string) {
    return this.actions.filter((a) => a.action.type === "vote" && (!memberId || a.action.input.memberId === memberId));
  }
}

export function must(r: ActionResult): Extract<ActionResult, { ok: true }> {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r;
}

/** Answers for the five T-06 ideate steps after a pitch (genre, core loop, mechanics): take the defaults. */
export const DEFAULTS = ["ok", "ok", "ok"];
