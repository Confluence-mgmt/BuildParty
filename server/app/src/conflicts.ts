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
  type ConflictCardView, type ConflictCase, type ConflictPick, type ConflictResolver, type ConflictQuestion, type DecisionRecord, type MergeQueue,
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
/** Decisions kept in memory (undoable until forgotten); older ones live on in the history file. */
const MAX_DECISIONS = 20;

export class PartyConflicts {
  readonly resolver: DirectorResolver;
  /** What the merge queue calls: the resolver, plus closing the card when a case fails. */
  readonly director: ConflictResolver;
  /** decision id -> the two owners (Undo rights outlive the card on screen). */
  private readonly owners = new Map<string, string[]>();
  /** Decisions being undone right now (never forgotten mid-undo). */
  private readonly undoing = new Set<string>();
  private closed = false;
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
      // A kept change is announced, recorded and its loser offered a rework only once it is live.
      untilLive: true,
      timeoutMs,
      ...(this.o.now ? { now: this.o.now } : {}),
    });
    this.director = {
      resolve: (c) =>
        this.resolver.resolve(c).catch((e: unknown) => {
          this.failed(c, e);
          throw e;
        }),
      maxDecisionMs: () => this.resolver.maxDecisionMs(),
      settled: (id, how, why) => this.resolver.settled(id, how, why),
    };
  }

  /** A case that threw after its card went up: close the card so nobody waits on it. */
  private failed(c: ConflictCase, e: unknown): void {
    this.log(`case ${c.change.id} vs ${c.live.id} failed: ${(e as Error)?.message ?? e}`);
    for (const [id, card] of this.cards) {
      if (card.decided || card.stage === "undone" || card.sides[0]!.taskId !== c.change.id || card.sides[1]!.taskId !== c.live.id) continue;
      this.release(id);
      this.cards.delete(id);
      this.lines.delete(`${c.change.id}\n${c.live.id}`);
      this.resolver.dropCard(id);
    }
    this.o.notice?.(null, "warn", "The Director couldn't settle a clash between two lanes; that change goes back to its lane to be redone.", "conflict");
    this.o.changed();
  }

  /** Ends every open question of a card (owners: either, leader: no pick, vote: closed). */
  private release(cardId: string): void {
    const w = this.waits.get(cardId);
    if (!w) return;
    for (const [, o] of w.owners) o.done("either");
    w.owners.clear();
    const l = w.leader;
    w.leader = undefined;
    l?.done(undefined);
    w.vote?.done();
    this.waits.delete(cardId);
  }

  /**
   * The party's agents closed: nobody is asked any more, but nothing is
   * decided for them either. Open questions are dropped unanswered, so an
   * open case ends on the timeout (the Director's pick, undoable), never as
   * a made-up owner answer or vote.
   */
  close(): void {
    this.closed = true;
    this.waits.clear();
  }

  /** A promise that only ends when the case closes (the timeout path decides). */
  private unanswered<T>(signal: AbortSignal | undefined, value: T): Promise<T> {
    return new Promise<T>((resolve) => {
      if (signal?.aborted) return resolve(value);
      signal?.addEventListener("abort", () => resolve(value), { once: true });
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
    if (view.decided) this.owners.set(view.decided.decisionId, view.sides.map((s) => s.ownerId).filter((x): x is string => !!x));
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
   * A chat line from a member who is being asked. Only a short, whole
   * answer counts ("mine", "keep theirs", "either is fine", "the mix",
   * "Ana's"); a question or a longer line goes to the buddy as usual, so
   * chat never decides a clash by accident. Votes are card-only.
   */
  hear(memberId: string, text: string): boolean {
    const pickOf = (card: ConflictCardView, side?: "change" | "live"): CardPick | undefined => answerOf(text, card, side);
    for (const [cardId, w] of this.waits) {
      const card = this.cards.get(cardId);
      if (!card || card.stage === "vote") continue;
      const owner = w.owners.get(memberId);
      const leader = w.leader?.id === memberId;
      if (!owner && !leader) continue;
      const pick = pickOf(card, owner?.side);
      if (!pick || (pick === "either" && !owner)) continue;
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
    if (!w) return { ok: false, note: this.closed ? "The party's agents are closed; the Director's pick applies at the timeout." : "Hold on, the card is not open yet." };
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
    if (!r) return { ok: false, note: "That decision is too old to undo (or the server restarted). Ask your buddy for the change instead." };
    const st = this.o.board();
    const owners = this.owners.get(decisionId) ?? [];
    if (!(owners.includes(memberId) || st.party.hostId === memberId || (st.party.mode === "leader" && st.party.leaderId === memberId))) {
      return { ok: false, note: "Only the two owners, the host or the leader can undo this." };
    }
    if (this.resolver.isPending(decisionId)) return { ok: false, note: "Undo is available once the kept version is live." };
    if (!r.undoable) return { ok: false, note: "This was decided by the friends, so it has no undo. Ask your buddy for a change instead." };
    const queue = this.o.queue();
    if (!queue) return { ok: false, note: "The game is not taking changes right now; try again in a moment." };
    if (this.undoing.has(decisionId)) return { ok: false, note: "That undo is already on its way." };
    let out: Outcome;
    this.undoing.add(decisionId);
    try {
      out = await this.resolver.undo(decisionId, (p) => queue.restore(p));
    } catch (e) {
      return { ok: false, note: `Couldn't undo: ${(e as Error).message}` };
    } finally {
      this.undoing.delete(decisionId);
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
    if (this.closed) return this.unanswered<OwnerAnswer>(signal, "either");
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
    if (this.closed) return this.unanswered<ConflictPick | undefined>(signal, undefined);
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
    if (signal?.aborted) return Promise.resolve({});
    if (this.closed) return this.unanswered<Record<string, ConflictPick>>(signal, {});
    const card = this.cards.get(q.cardId);
    const w = this.waitsFor(q.cardId);
    const left = card ? card.deadlineAt - this.now() - 1000 : 0;
    const ms = Math.max(0, Math.min(this.o.voteMs ?? 60_000, left));
    return new Promise((resolve) => {
      const picks = new Map<string, ConflictPick>();
      let timer: NodeJS.Timeout | undefined;
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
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
    // Old decisions leave memory (the history file keeps them); they can't be undone after that.
    const ds = this.resolver.decisions;
    let shown = false;
    for (const d of ds.slice(0, Math.max(0, ds.length - MAX_DECISIONS))) {
      if (this.undoing.has(d.id) || !this.resolver.forget(d.id)) continue;
      this.owners.delete(d.id);
      // A card still on screen loses its Undo with the decision.
      for (const c of this.cards.values()) {
        if (c.decided?.decisionId === d.id && c.decided.undoable) {
          c.decided = { ...c.decided, undoable: false };
          shown = true;
        }
      }
    }
    if (shown) this.o.changed();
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

/** Filler around a short answer ("keep mine please!"). */
const FILLER = /\b(please|pls|thanks|thank you|ok|okay|yes|yeah|yep|i'?d|i would|i want|i'?ll take|let'?s|keep|pick|go with|use|the|version|one|it'?s|is)\b/g;

/**
 * A short whole answer to "yours, theirs, mix or either?", or undefined.
 * `side` is the asked owner's side (mine/theirs need it).
 */
export function answerOf(text: string, card: Pick<ConflictCardView, "sides" | "options">, side?: "change" | "live"): CardPick | undefined {
  const t = text.toLowerCase().trim();
  if (!t || t.includes("?") || t.length > 60) return undefined;
  const either = /^(either|either (one|is|are) fine|whatever|i don'?t mind|don'?t mind|do not mind|no preference|both (are )?(fine|ok|okay|good)|both work|fine either way|up to them|you pick)[.! ]*$/;
  if (either.test(t.replace(/\b(please|thanks)\b/g, "").trim())) return "either";
  const core = t.replace(/[.,!']/g, (m) => (m === "'" ? "'" : " ")).replace(FILLER, " ").replace(/\s+/g, " ").trim();
  if (/^(mix|merged?|the mix|both|a bit of both|mix of both|(the )?director'?s mix)$/.test(core)) return card.options.some((o) => o.pick === "merged") ? "merged" : undefined;
  if (side && /^(mine|my|my own|my change|me)$/.test(core)) return side;
  if (side && /^(theirs|their|their change|them)$/.test(core)) return side === "change" ? "live" : "change";
  const named = card.sides.filter((s) => {
    const n = s.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`^${n}('?s)?$`).test(core);
  });
  return named.length === 1 ? named[0]!.pick : undefined;
}
