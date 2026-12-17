/**
 * T-51b: lane disagreements in a live party. T-51 built the rules
 * (server/mergequeue/src/director.ts, `DirectorResolver`): owners first,
 * then the leader or a quick vote, the Director's pick on timeout with
 * one-tap Undo, the loser parked. This file attaches them to a party:
 *
 *   - the owners are asked by their own buddy ("buddy-say") and answer on
 *     the Board card (`conflict-pick`) or in chat ("mine", "theirs", "either");
 *   - leader mode: the leader's buddy asks and the leader picks on the card;
 *   - everyone (and inspire) mode: a quick vote on the card, picks hidden
 *     until the decision (only who has voted shows), closing early when
 *     every member has voted;
 *   - the card is the session's `conflicts` (protocol ConflictCard), with
 *     each side's changed lines as its before/after;
 *   - Undo (`conflict-undo`) sends the parked version back through the
 *     game's merge queue (`queue.restore`), which rebases, gates and puts
 *     it live like any change;
 *   - the losing owner's buddy offers a rework (a call-out on the parked
 *     files: the buddy asks, a yes makes a lane task);
 *   - every decision goes to the party's decision history (JSON lines next
 *     to the parking lot) and the Board notices.
 *
 * The merge queue applies the decision (the kept version, then T-20's live
 * patch); nothing here writes the game folder.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BoardState, ConflictCard } from "@buildparty/protocol";
import { ClaudeConflictRecommender, SpendMeter } from "../../agents/director/src/index.ts";
import { partyScoped } from "../../budget/src/registry.ts";
import {
  DEFAULT_CONFLICT_TIMEOUT_MS, DirectorResolver, ParkingLot,
  type ConflictCardView, type ConflictCase, type ConflictPick, type ConflictQuestion, type DecisionRecord, type MergeQueue,
  type OwnerAnswer, type OwnerQuestion, type Outcome, type Parked, type PartyRules, type Recommender,
} from "../../mergequeue/src/index.ts";

export type CardPick = ConflictPick | "either";

export interface PartyConflictsOptions {
  board: () => BoardState;
  /** The member's own buddy says this to them. */
  say: (memberId: string, text: string) => void | Promise<void>;
  /** A Board notice to everyone (null) or one member. */
  notice?: (memberId: string | null, level: "info" | "warn", text: string, code: string) => void;
  /** The session changed (cards). */
  changed: () => void;
  /** The party game's merge queue, when it has one (Undo goes through it). */
  queue: () => MergeQueue | undefined;
  /** The losing owner's buddy offers to rework the parked version as a new task. */
  rework?: (ownerId: string, parked: Parked, r: DecisionRecord) => void;
  /** The Director's pick (Opus in production; default: keep the live version). */
  recommender?: Recommender;
  /** The party's parking lot and decision history. */
  dir: string;
  /** Host timeout: the Director's pick applies after it. Default BP_CONFLICT_TIMEOUT_MS, else 3 min. */
  timeoutMs?: number;
  /** Longest quick vote (it also ends 1 s before the timeout). Default 60 s. */
  voteMs?: number;
  log?: (line: string) => void;
  now?: () => number;
}

/** What one card waits for at its current stage. */
interface Waits {
  owners: Map<string, { side: "change" | "live"; done: (a: OwnerAnswer) => void }>;
  leader?: { id: string; done: (p: ConflictPick | undefined) => void };
  vote?: { voters: string[]; picks: Map<string, ConflictPick>; done: () => void };
  answered: Set<string>;
}

/** The newest cards the session shows (open ones first in line, then the last decided). */
const MAX_CARDS = 6;
const MAX_LINES = 6;

export class PartyConflicts {
  readonly resolver: DirectorResolver;
  readonly parking: ParkingLot;
  private readonly cards = new Map<string, ConflictCardView>();
  private readonly waits = new Map<string, Waits>();
  /** Before/after lines per case (`change id\nlive id`), filled when the case opens. */
  private readonly lines = new Map<string, { change?: string; live?: string; before?: string }>();
  private readonly historyFile: string;
  private readonly now: () => number;

  constructor(private readonly o: PartyConflictsOptions) {
    mkdirSync(o.dir, { recursive: true });
    this.parking = new ParkingLot(join(o.dir, "parked"));
    this.historyFile = join(o.dir, "decisions.jsonl");
    this.now = o.now ?? Date.now;
    const env = Number(process.env.BP_CONFLICT_TIMEOUT_MS);
    const timeoutMs = o.timeoutMs ?? (Number.isFinite(env) && env > 0 ? env : DEFAULT_CONFLICT_TIMEOUT_MS);
    this.resolver = new DirectorResolver({
      ask: (ownerId, q, signal) => this.askOwner(ownerId, q, signal),
      party: () => this.rules(timeoutMs),
      leaderPick: (leaderId, q, signal) => this.askLeader(leaderId, q, signal),
      vote: (q, voters, signal) => this.vote(q, voters, signal),
      ...(o.recommender ? { recommender: o.recommender } : {}),
      frames: async (c) => {
        this.lines.set(`${c.change.id}\n${c.live.id}`, excerpts(c));
        return {};
      },
      name: (id) => this.nameOf(id),
      card: (view) => this.onCard(view),
      notice: (text) => o.notice?.(null, "info", text.slice(0, 4000), "conflict"),
      history: (r) => this.record(r),
      offerRework: (ownerId, parked, r) => {
        if (!this.isMember(ownerId)) return;
        try {
          o.rework?.(ownerId, parked, r);
        } catch (e) {
          this.log(`rework offer for ${parked.id}: ${(e as Error).message}`);
        }
      },
      parking: this.parking,
      timeoutMs,
      ...(this.o.now ? { now: this.o.now } : {}),
    });
  }

  // ---------------------------------------------------------------- session

  /** The session's conflict cards, newest last. */
  session(): ConflictCard[] {
    const all = [...this.cards.values()];
    const open = all.filter((c) => !c.decided && c.stage !== "undone");
    const closed = all.filter((c) => c.decided || c.stage === "undone");
    const shown = [...closed.slice(-Math.max(1, MAX_CARDS - open.length)), ...open].slice(-MAX_CARDS);
    return shown.map((c) => this.view(c));
  }

  private view(c: ConflictCardView): ConflictCard {
    const w = this.waits.get(c.id);
    const ln = this.lines.get(`${c.sides[0]!.taskId}\n${c.sides[1]!.taskId}`) ?? {};
    const open = !c.decided && c.stage !== "undone";
    const waitingFor = !open || !w ? [] : c.stage === "asking-owners" ? [...w.owners.keys()] : c.stage === "leader" ? (w.leader ? [w.leader.id] : []) : (w.vote?.voters.filter((m) => !w.vote!.picks.has(m)) ?? []);
    return {
      id: c.id,
      text: clip(c.text, 4000),
      files: c.files.slice(0, 20),
      sides: c.sides.map((s) => ({
        pick: s.pick,
        ...(s.ownerId ? { ownerId: s.ownerId } : {}),
        name: clip(s.name, 200),
        title: clip(s.title, 200),
        taskId: s.taskId.slice(0, 64),
        ...(s.frame && s.frame.length <= 2048 ? { frame: s.frame } : {}),
        ...(ln[s.pick] ? { lines: ln[s.pick] } : {}),
      })) as ConflictCard["sides"],
      ...(ln.before ? { before: ln.before } : {}),
      options: c.options.map((x) => ({ pick: x.pick, label: clip(x.label, 400) })),
      recommended: c.recommended,
      recommendedWhy: clip(c.recommendedWhy, 400),
      stage: c.stage,
      deadlineAt: Math.max(0, Math.round(c.deadlineAt)),
      waitingFor: waitingFor.slice(0, 6),
      answered: open && w ? [...w.answered].slice(0, 6) : [],
      ...(c.decided ? { decided: { ...c.decided, why: clip(c.decided.why, 600) } } : {}),
    };
  }

  private onCard(view: ConflictCardView): void {
    const was = this.cards.get(view.id);
    // A new stage: the picks of the last one are done.
    if (was && was.stage !== view.stage) this.waits.get(view.id)?.answered.clear();
    this.cards.set(view.id, view);
    if (view.decided || view.stage === "undone") this.waits.delete(view.id);
    // Forget old decided cards (the history file keeps every decision).
    const closed = [...this.cards.values()].filter((c) => c.decided || c.stage === "undone");
    for (const c of closed.slice(0, Math.max(0, closed.length - MAX_CARDS))) {
      this.cards.delete(c.id);
      this.lines.delete(`${c.sides[0]!.taskId}\n${c.sides[1]!.taskId}`);
    }
    this.o.changed();
  }

  // ---------------------------------------------------------------- answers

  /** True while the member's buddy waits for their answer on a card (their next chat line may be it). */
  wants(memberId: string): boolean {
    for (const w of this.waits.values()) if (w.owners.has(memberId) || w.leader?.id === memberId) return true;
    return false;
  }

  /**
   * A chat line from a member who is being asked: "mine", "theirs",
   * "either", "mix" (or "keep Ana's"). False when it says none of those (the
   * line goes to the buddy as usual).
   */
  hear(memberId: string, text: string): boolean {
    const t = text.toLowerCase();
    const word = (re: RegExp) => re.test(t);
    for (const [cardId, w] of this.waits) {
      const card = this.cards.get(cardId);
      if (!card) continue;
      const owner = w.owners.get(memberId);
      const sideOf = (who: "mine" | "theirs") => (who === "mine" ? owner?.side : owner?.side === "change" ? "live" : "change");
      let pick: CardPick | undefined;
      if (word(/\b(either|whatever|don'?t mind|do not mind|both fine|no preference)\b/)) pick = "either";
      else if (word(/\b(mix|merged?|both|a bit of both)\b/) && card.options.some((x) => x.pick === "merged")) pick = "merged";
      else if (owner && word(/\b(mine|my version|my one|keep my)\b/)) pick = sideOf("mine");
      else if (owner && word(/\b(theirs|their version|their one|keep their)\b/)) pick = sideOf("theirs");
      else {
        const named = card.sides.find((s) => s.name && t.includes(s.name.toLowerCase()));
        if (named && card.sides.filter((s) => t.includes(s.name.toLowerCase())).length === 1) pick = named.pick;
      }
      if (!pick) continue;
      if (pick === "either" && !owner) continue;
      if (this.pick(memberId, cardId, pick).ok) return true;
    }
    return false;
  }

  /** A pick on a card (`conflict-pick`): an owner's answer, the leader's pick, or a vote. */
  pick(memberId: string, cardId: string, pick: CardPick): { ok: boolean; note?: string } {
    const card = this.cards.get(cardId);
    const w = this.waits.get(cardId);
    if (!card || card.decided || card.stage === "undone") return { ok: false, note: "That disagreement is already settled." };
    if (pick !== "either" && !card.options.some((x) => x.pick === pick)) return { ok: false, note: "That version is not on this card." };
    if (!w) return { ok: false, note: "Hold on, the card is not open yet." };
    if (card.stage === "asking-owners") {
      const owner = w.owners.get(memberId);
      if (!owner) return { ok: false, note: `The two owners pick first (${card.sides.map((s) => s.name).join(" and ")}).` };
      const answer: OwnerAnswer = pick === "either" ? "either" : pick === "merged" ? "merged" : pick === owner.side ? "mine" : "theirs";
      w.owners.delete(memberId);
      w.answered.add(memberId);
      owner.done(answer);
      this.o.changed();
      return { ok: true };
    }
    if (pick === "either") return { ok: false, note: "Pick one of the versions." };
    if (card.stage === "leader") {
      if (!w.leader || w.leader.id !== memberId) return { ok: false, note: "In leader mode the leader decides this one." };
      const l = w.leader;
      w.leader = undefined;
      w.answered.add(memberId);
      l.done(pick);
      this.o.changed();
      return { ok: true };
    }
    if (card.stage === "vote") {
      if (!w.vote || !w.vote.voters.includes(memberId)) return { ok: false, note: "Only party members vote." };
      w.vote.picks.set(memberId, pick);
      w.answered.add(memberId);
      if (w.vote.voters.every((m) => w.vote!.picks.has(m))) w.vote.done();
      this.o.changed();
      return { ok: true };
    }
    return { ok: false, note: "That disagreement is already settled." };
  }

  /** One-tap Undo (`conflict-undo`): either owner, the host or the leader. */
  async undo(memberId: string, decisionId: string): Promise<{ ok: boolean; note?: string }> {
    const r = this.resolver.decisions.find((d) => d.id === decisionId);
    if (!r) return { ok: false, note: "There is no such decision." };
    const st = this.o.board();
    const card = [...this.cards.values()].find((c) => c.decided?.decisionId === decisionId);
    const owners = card ? card.sides.map((s) => s.ownerId) : [];
    if (!(owners.includes(memberId) || st.party.hostId === memberId || st.party.leaderId === memberId)) {
      return { ok: false, note: "Only the two owners, the host or the leader can undo this." };
    }
    if (!r.undoable) return { ok: false, note: "This was decided by the friends, so it has no undo. Ask your buddy for a change instead." };
    const queue = this.o.queue();
    if (!queue) return { ok: false, note: "The game is not taking changes right now; try again in a moment." };
    let out: Outcome;
    try {
      out = await this.resolver.undo(decisionId, (p) => queue.restore(p));
    } catch (e) {
      return { ok: false, note: `Couldn't undo: ${(e as Error).message}` };
    }
    this.o.changed();
    return out.status === "merged" ? { ok: true } : { ok: false, note: `Couldn't undo yet: ${(out as { reason?: string }).reason ?? out.status}` };
  }

  /** Every decision this party made, oldest first (the last record per id wins: an undo updates it). */
  decisions(): Omit<DecisionRecord, "resolution">[] {
    if (!existsSync(this.historyFile)) return [];
    const byId = new Map<string, Omit<DecisionRecord, "resolution">>();
    for (const line of readFileSync(this.historyFile, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as Omit<DecisionRecord, "resolution">;
        byId.set(r.id, r);
      } catch {
        // A torn last line (crash mid-write) is skipped.
      }
    }
    return [...byId.values()];
  }

  /** A member left: their open questions count as "either" (the leader's: no pick). */
  memberLeft(memberId: string): void {
    for (const w of this.waits.values()) {
      const o = w.owners.get(memberId);
      if (o) (w.owners.delete(memberId), o.done("either"));
      if (w.leader?.id === memberId) {
        const l = w.leader;
        w.leader = undefined;
        l.done(undefined);
      }
      if (w.vote) {
        w.vote.voters = w.vote.voters.filter((m) => m !== memberId);
        if (w.vote.voters.every((m) => w.vote!.picks.has(m))) w.vote.done();
      }
    }
    this.o.changed();
  }

  // ---------------------------------------------------------------- the resolver's hooks

  private rules(timeoutMs: number): PartyRules {
    const st = this.o.board();
    return {
      mode: st.party.mode,
      ...(st.party.mode === "leader" && st.party.leaderId ? { leaderId: st.party.leaderId } : {}),
      members: st.members.map((m) => m.id),
      timeoutMs,
    };
  }

  private waitsFor(cardId: string): Waits {
    let w = this.waits.get(cardId);
    if (!w) this.waits.set(cardId, (w = { owners: new Map(), answered: new Set() }));
    return w;
  }

  private askOwner(ownerId: string, q: OwnerQuestion, signal?: AbortSignal): Promise<OwnerAnswer> {
    // Someone who left (or never joined) can't answer: they don't mind.
    if (!q.cardId || !this.isMember(ownerId)) return Promise.resolve("either");
    const card = this.cards.get(q.cardId);
    const side = card?.sides.find((s) => s.taskId === q.mine.taskId && s.ownerId === ownerId)?.pick ?? (card?.sides[0]?.taskId === q.mine.taskId ? "change" : "live");
    const w = this.waitsFor(q.cardId);
    return new Promise<OwnerAnswer>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("closed"));
      w.owners.set(ownerId, { side, done: resolve });
      signal?.addEventListener("abort", () => {
        w.owners.delete(ownerId);
        reject(new Error("closed"));
      }, { once: true });
      this.o.changed();
      void Promise.resolve(this.o.say(ownerId, `${q.text} Tap your pick on the Board card, or tell me: mine, theirs${q.mergedOffered ? ", mix" : ""} or either.`)).catch(() => undefined);
    });
  }

  private askLeader(leaderId: string, q: ConflictQuestion, signal?: AbortSignal): Promise<ConflictPick | undefined> {
    if (!this.isMember(leaderId)) return Promise.resolve(undefined);
    const w = this.waitsFor(q.cardId);
    return new Promise<ConflictPick | undefined>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("closed"));
      w.leader = { id: leaderId, done: resolve };
      signal?.addEventListener("abort", () => {
        if (w.leader?.id === leaderId) w.leader = undefined;
        reject(new Error("closed"));
      }, { once: true });
      this.o.changed();
      void Promise.resolve(this.o.say(leaderId, `The owners disagree and you lead, so you decide: ${q.text} Pick a version on the Board card.`)).catch(() => undefined);
    });
  }

  private vote(q: ConflictQuestion, voters: string[], signal?: AbortSignal): Promise<Record<string, ConflictPick>> {
    const card = this.cards.get(q.cardId);
    const w = this.waitsFor(q.cardId);
    const left = card ? card.deadlineAt - this.now() - 1000 : 0;
    const ms = Math.max(0, Math.min(this.o.voteMs ?? 60_000, left));
    return new Promise((resolve) => {
      const picks = new Map<string, ConflictPick>();
      let timer: NodeJS.Timeout | undefined;
      const done = () => {
        clearTimeout(timer);
        if (w.vote?.picks === picks) w.vote = undefined;
        resolve(Object.fromEntries(picks));
      };
      w.vote = { voters: voters.filter((m) => this.isMember(m)), picks, done };
      timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
      if (w.vote.voters.length === 0) return done();
      this.o.changed();
      for (const m of w.vote.voters) void Promise.resolve(this.o.say(m, `Quick vote, everyone: ${q.text} Pick a version on the Board card.`)).catch(() => undefined);
    });
  }

  private record(r: DecisionRecord): void {
    const { resolution: _r, ...rest } = r;
    try {
      appendFileSync(this.historyFile, `${JSON.stringify(rest)}\n`);
    } catch (e) {
      this.log(`decision history: ${(e as Error).message}`);
    }
    this.log(`decision ${r.id}: kept ${r.pick} by ${r.by}${r.undoneAt ? " (undone)" : ""}`);
  }

  private isMember(id: string): boolean {
    return this.o.board().members.some((m) => m.id === id);
  }

  private nameOf(id: string): string {
    return this.o.board().members.find((m) => m.id === id)?.name ?? id;
  }

  private log(line: string): void {
    this.o.log?.(`[conflicts] ${line}`);
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s) || "-";

/**
 * Each side's changed lines and the lines they both started from: the
 * card's before and after when there are no demo frames. Text files only.
 */
export function excerpts(c: ConflictCase): { change?: string; live?: string; before?: string } {
  const out: { change: string[]; live: string[]; before: string[] } = { change: [], live: [], before: [] };
  for (const f of c.files) {
    const isText = (b: Buffer | null) => b === null || !b.subarray(0, 8000).includes(0);
    if (!isText(f.base) || !isText(f.live) || !isText(f.change)) continue;
    const lines = (b: Buffer | null) => (b === null ? [] : b.toString("utf8").split("\n"));
    const base = lines(f.base);
    const baseSet = new Set(base);
    const live = lines(f.live);
    const change = lines(f.change);
    const added = (xs: string[]) => xs.filter((l) => l.trim() && !baseSet.has(l));
    const kept = new Set([...live, ...change]);
    out.change.push(...added(change));
    out.live.push(...added(live));
    out.before.push(...base.filter((l) => l.trim() && !kept.has(l)));
  }
  const join = (xs: string[]) => {
    const s = [...new Set(xs.map((l) => l.trim()))].slice(0, MAX_LINES).join("\n");
    return s ? clip(s, 600) : undefined;
  };
  const r: { change?: string; live?: string; before?: string } = {};
  const ch = join(out.change);
  const lv = join(out.live);
  const bf = join(out.before);
  if (ch) r.change = ch;
  if (lv) r.live = lv;
  if (bf) r.before = bf;
  return r;
}

// ------------------------------------------------------------------ party wiring

/** Share of the party's usage for the Director's conflict picks (Opus) [guess], floor $0.50. */
export const CONFLICT_SHARE = 0.03;

export interface PartyConflictDeps {
  partyId: string;
  /** live: the Director's pick is Opus (ClaudeConflictRecommender); fake/none: keep the live version. */
  models: "live" | "fake" | "none";
  board: () => BoardState | undefined;
  say: (memberId: string, text: string) => void | Promise<void>;
  notice?: (memberId: string | null, level: "info" | "warn", text: string, code: string) => void;
  changed: () => void;
  /** The game queues (T-20b registry): Undo goes through the party game's queue. */
  queues?: { has(game: string): boolean; get(game: string, make: () => never): MergeQueue };
  /** The rework offer: a call-out from the losing owner (their buddy asks, a yes makes a task). */
  callout?: (memberId: string, req: { text: string; chips: never[]; label: string }) => Promise<{ ok: boolean; note?: string }>;
  dir: string;
  timeoutMs?: number;
  voteMs?: number;
  log?: (line: string) => void;
}

/**
 * The party's conflicts, as PartyAgents registers them (one line there):
 * the board may not be attached yet when the queue is made, so every hook
 * reads it late.
 */
export function partyConflicts(d: PartyConflictDeps): PartyConflicts {
  let made: Recommender | undefined;
  const recommender: Recommender | undefined =
    d.models === "live"
      ? {
          recommend: (c) => {
            made ??= partyScoped(new ClaudeConflictRecommender(new SpendMeter(Math.max(0.5, (d.board()?.party.budgetUsd ?? 10) * CONFLICT_SHARE))), d.partyId, "director");
            return made.recommend(c);
          },
        }
      : undefined;
  return new PartyConflicts(conflictOptions(d, recommender));
}

function conflictOptions(d: PartyConflictDeps, recommender: Recommender | undefined): PartyConflictsOptions {
  const empty = { party: { id: d.partyId, mode: "everyone", hostId: "", budgetUsd: 0 }, members: [], lanes: [], tasks: [], cards: [], claims: [], status: [] } as unknown as BoardState;
  return {
    board: () => d.board() ?? empty,
    say: d.say,
    ...(d.notice ? { notice: d.notice } : {}),
    changed: d.changed,
    queue: () => {
      const slug = d.board()?.party.gameSlug;
      if (!slug || !d.queues?.has(slug)) return undefined;
      return d.queues.get(slug, () => {
        throw new Error("no queue");
      });
    },
    rework: (ownerId, parked) => {
      if (!d.callout) return;
      const text = `Rework my version "${parked.title}" (parked after the lane disagreement on ${[...parked.files.keys()].slice(0, 3).join(", ")}) so it works with what the game kept`;
      void d.callout(ownerId, { text: text.slice(0, 4000), chips: [], label: "game" }).then(
        (r) => {
          if (!r.ok) d.log?.(`[conflicts] rework offer for ${parked.id}: ${r.note ?? "refused"}`);
        },
        (e) => d.log?.(`[conflicts] rework offer for ${parked.id}: ${e}`),
      );
    },
    ...(recommender ? { recommender } : {}),
    dir: d.dir,
    ...(d.timeoutMs !== undefined ? { timeoutMs: d.timeoutMs } : {}),
    ...(d.voteMs !== undefined ? { voteMs: d.voteMs } : {}),
    ...(d.log ? { log: d.log } : {}),
  };
}
