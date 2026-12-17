// BuddyHub: the real BuddyGateway. One Buddy per member, created lazily and
// restored from the MemoryStore (so a server restart keeps each buddy's
// memory). Work for one member runs one call at a time, in order.
import type { Card } from "@buildparty/protocol";
import { Buddy } from "./buddy.ts";
import { DEFAULT_MAX_TURNS, InMemoryStore, newRecord, type MemoryStore } from "./memory.ts";
import { SpendMeter, type BuddyModel } from "./model.ts";
import { portFromLink, type BoardEvent, type BoardPort, type BuddyGateway, type NoticeInput, type PartyLink } from "./types.ts";

/** Default per-member model spend cap, in USD [guess: one party session is a few cents per friend]. */
export const DEFAULT_CAP_USD = 0.5;

export interface HubOptions {
  /** Set here, or later by `attach(link)` (the T-10 room does that). */
  port?: BoardPort;
  store?: MemoryStore;
  /** A model per member, metered on that member's cap. Undefined: built-in wording only. */
  modelFor?: (memberId: string, meter: SpendMeter) => BuddyModel | undefined;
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

  /** Run fn for one member after anything already queued for them; save afterwards. */
  private run(memberId: string, fn: (b: Buddy) => Promise<void>): Promise<void> {
    const prev = this.chains.get(memberId) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const b = await this.buddy(memberId);
        try {
          await fn(b);
        } finally {
          b.rec.spentUsd = this.meters.get(memberId)!.spentUsd;
          await this.store.save(b.rec);
        }
      });
    this.chains.set(memberId, next);
    return next;
  }

  private buddy(memberId: string): Promise<Buddy> {
    let b = this.buddies.get(memberId);
    if (!b) {
      b = (async () => {
        const rec = (await this.store.load(memberId)) ?? newRecord(memberId);
        const meter = new SpendMeter(this.o.capUsd ?? DEFAULT_CAP_USD, rec.spentUsd);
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

  /** Every member on the live Board (the Director is never a member). */
  private memberIds(): string[] {
    return this.board.state().members.map((m) => m.id);
  }

  // ------------------------------------------------------------ BuddyGateway

  attach(link: PartyLink): void {
    this.port = portFromLink(link);
  }

  onMemberJoined(memberId: string): Promise<void> {
    return this.run(memberId, (b) => b.greet());
  }

  onChat(memberId: string, text: string): Promise<void> {
    return this.run(memberId, (b) => b.hear(text));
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
