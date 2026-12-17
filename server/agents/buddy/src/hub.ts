// BuddyHub: the real BuddyGateway. One Buddy per member, created lazily and
// restored from the MemoryStore (so a server restart keeps each buddy's
// memory). Work for one member runs one call at a time, in order.
import type { Card } from "@buildparty/protocol";
import { Buddy } from "./buddy.ts";
import { addTurn, DEFAULT_MAX_TURNS, InMemoryStore, newRecord, type MemoryStore } from "./memory.ts";
import { SpendMeter, type BuddyModel } from "./model.ts";
import { portFromLink, type BoardEvent, type BoardPort, type BuddyGateway, type NoticeInput, type PartyLink } from "./types.ts";
import { chatAsks } from "./asks.ts";
import { budgets, withCost } from "../../../budget/src/registry.ts";

/** Per-member cap when there is no Board to read a budget from (tests, tools) [guess]. */
export const DEFAULT_CAP_USD = 0.5;
/** Share of the host's party budget that all buddies together may spend [guess: the rest pays the Director, Producer and builds]. */
export const BUDDY_SHARE = 0.25;
/** No buddy's cap goes below this, so a tiny budget still allows a short chat [guess]. */
export const BUDDY_FLOOR_USD = 0.25;

/**
 * A friend's buddy cap from the host's budget (T-15): the buddies' share of
 * `budgetUsd`, divided across the members now in the party, never under the
 * floor. Recomputed before every call, so a new friend lowers everyone's cap.
 */
export function buddyCapUsd(budgetUsd: number, members: number): number {
  const share = (Math.max(0, budgetUsd) * BUDDY_SHARE) / Math.max(1, members);
  // Whole cents, rounded down so the buddies never get more than their share (above the floor).
  return Math.max(BUDDY_FLOOR_USD, Math.floor(share * 100) / 100);
}

export interface HubOptions {
  /** Set here, or later by `attach(link)` (the T-10 room does that). */
  port?: BoardPort;
  store?: MemoryStore;
  /** A model per member, metered on that member's cap. Undefined: built-in wording only. */
  modelFor?: (memberId: string, meter: SpendMeter) => BuddyModel | undefined;
  /** A fixed cap for every member. Absent: derived from the party budget (`buddyCapUsd`). */
  capUsd?: number;
  maxTurns?: number;
}

export class BuddyHub implements BuddyGateway {
  readonly store: MemoryStore;
  private buddies = new Map<string, Promise<Buddy>>();
  private chains = new Map<string, Promise<unknown>>();
  private meters = new Map<string, SpendMeter>();

  private port?: BoardPort;

  constructor(private o: HubOptions = {}) {
    this.store = o.store ?? new InMemoryStore();
    this.port = o.port;
  }

  private get board(): BoardPort {
    if (!this.port) throw new Error("BuddyHub: no port yet (call attach(link) first)");
    return this.port;
  }

  /** The party (from the Board), for its budget meter and chat asks. */
  private partyId(): string | undefined {
    try {
      return this.port?.state().party.id;
    } catch {
      return undefined;
    }
  }

  /** Run fn for one member after anything already queued for them; save afterwards. */
  private run(memberId: string, fn: (b: Buddy) => Promise<void>): Promise<void> {
    const prev = this.chains.get(memberId) ?? Promise.resolve();
    const partyId = this.partyId();
    const next = prev
      .catch(() => undefined)
      // T-32b: this buddy's model calls are charged to its friend on the party's meter.
      .then(() => withCost({ partyId, agent: "buddy", memberId }, async () => {
        const b = await this.buddy(memberId);
        this.meters.get(memberId)!.capUsd = this.capFor();
        try {
          await fn(b);
        } finally {
          b.rec.spentUsd = this.meters.get(memberId)!.spentUsd;
          await this.store.save(b.rec);
        }
      }));
    this.chains.set(memberId, next);
    return next;
  }

  private buddy(memberId: string): Promise<Buddy> {
    let b = this.buddies.get(memberId);
    if (!b) {
      b = (async () => {
        const rec = (await this.store.load(memberId)) ?? newRecord(memberId);
        const meter = new SpendMeter(this.capFor(), rec.spentUsd);
        this.meters.set(memberId, meter);
        const model = this.o.modelFor?.(memberId, meter);
        return new Buddy(memberId, rec, { port: this.board, model, meter, maxTurns: this.o.maxTurns ?? DEFAULT_MAX_TURNS });
      })();
      // A failed start (no port yet) must not stick: the next call tries again.
      b.catch(() => this.buddies.delete(memberId));
      this.buddies.set(memberId, b);
    }
    return b;
  }

  /** This party's per-member cap now: fixed, or from the host's budget and the member count. */
  capFor(): number {
    if (this.o.capUsd !== undefined) return this.o.capUsd;
    if (!this.port) return DEFAULT_CAP_USD;
    const s = this.port.state();
    return buddyCapUsd(s.party.budgetUsd, s.members.length);
  }

  /** Every member on the live Board (the Director is never a member). */
  private memberIds(): string[] {
    return this.board.state().members.map((m) => m.id);
  }

  // ------------------------------------------------------------ BuddyGateway

  attach(link: PartyLink): void {
    this.port = portFromLink(link);
    // T-32b: the budget meter speaks through the buddies and keeps a Budget status line on the Board.
    budgets.attach(link.partyId, {
      board: () => link.board(),
      say: (memberId, text) => void this.say(memberId, text).catch(() => undefined),
      status: (text, pct) => void link.act("pushStatus", { agent: "Budget", text: text.slice(0, 280), pct }),
    });
  }

  onMemberJoined(memberId: string): Promise<void> {
    return this.run(memberId, (b) => b.greet());
  }

  onChat(memberId: string, text: string): Promise<void> {
    return this.run(memberId, async (b) => {
      // T-32b: another agent's question to this friend (the Director about a friend's lanes, a cost estimate) reads the line first.
      const partyId = this.partyId();
      for (const a of partyId ? chatAsks.for(partyId, memberId) : []) {
        let took = false;
        try {
          took = await a.hear(text);
        } catch {
          took = false;
        }
        if (took) {
          addTurn(b.rec, { who: "friend", text }, this.o.maxTurns ?? DEFAULT_MAX_TURNS);
          return;
        }
      }
      await b.hear(text);
    });
  }

  say(memberId: string, text: string): Promise<void> {
    return this.run(memberId, (b) => b.speak(text));
  }

  async close(): Promise<void> {
    await this.idle();
  }

  // ------------------------------------------------------------ extras for T-15

  /** Board events from the party server: relay new cards, explain phase changes and failures. */
  async onBoardEvents(events: BoardEvent[]): Promise<void> {
    const state = this.board.state();
    const jobs: Promise<void>[] = [];
    for (const e of events) {
      if (e.type === "card-added" || e.type === "cards-merged") {
        const card: Card | undefined = state.cards.find((c) => c.id === e.cardId);
        if (!card) continue;
        for (const id of this.memberIds()) if (id !== card.authorId) jobs.push(this.run(id, (b) => b.relay(card)));
      } else if (e.type === "phase-started" || e.type === "task-status" || e.type === "plan-approved" || e.type === "mode-set") {
        for (const id of this.memberIds()) jobs.push(this.run(id, (b) => b.onEvent(e)));
      }
    }
    await Promise.all(jobs);
  }

  /** A notice for one member (memberId) or everyone (null), explained in plain words. */
  async onNotice(memberId: string | null, n: NoticeInput): Promise<void> {
    const ids = memberId ? [memberId] : this.memberIds();
    await Promise.all(ids.map((id) => this.run(id, (b) => b.notice(n))));
  }

  /** Spend so far for a member (USD). */
  spent(memberId: string): number {
    return this.meters.get(memberId)?.spentUsd ?? 0;
  }

  /** Wait for every queued call to finish (including calls queued while waiting). */
  async idle(): Promise<void> {
    for (;;) {
      const all = [...this.chains.values()];
      await Promise.allSettled(all);
      const now = [...this.chains.values()];
      if (now.length === all.length && now.every((p, i) => p === all[i])) return;
    }
  }
}
