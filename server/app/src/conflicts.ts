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
 *
 * T-51c: decisions.jsonl is also the case journal (`case-open`,
 * `case-decided`, `case-closed` lines next to the decision records). A
 * restarted party reloads it: undoable decisions come back with their card
 * and one-tap Undo, open cases reopen with the time they had left, and a
 * decision whose kept change was not live yet goes through the game's queue.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BoardState, ConflictCard } from "@buildparty/protocol";
import { ClaudeConflictRecommender, SpendMeter } from "../../agents/director/src/index.ts";
import { partyScoped } from "../../budget/src/registry.ts";
import {
  DEFAULT_CONFLICT_TIMEOUT_MS, DirectorResolver, ParkingLot,
  type ConflictCardView, type ConflictCase, type ConflictPick, type ConflictResolver, type ConflictQuestion, type DecisionRecord, type MergeQueue,
  type OwnerAnswer, type OwnerQuestion, type Outcome, type Parked, type PartyRules, type Recommender,
} from "../../mergequeue/src/index.ts";
import type { CaseEvent, Predecided } from "../../mergequeue/src/director.ts";
import type { SavedCase } from "../../mergequeue/src/parking.ts";
import type { FileMap, Resolution } from "../../mergequeue/src/types.ts";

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
  /**
   * T-51c: after a restart the game's queue is made on the party's first
   * build, so a kept change that was not live yet waits for it this long
   * (checked every `queuePollMs`, default 1 s) before it is recorded as
   * failed and parked for its owner. Default 10 min.
   */
  queueWaitMs?: number;
  queuePollMs?: number;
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

/**
 * T-51c: the cases (by card id) a party in this process still owns, per
 * party folder. A closed party's open case goes on (the game's queue still
 * waits for it), so a new party on the same folder in the same process
 * (the room was recreated) must not reopen it: it adopts the result instead.
 */
const owned = new Map<string, Map<string, PartyConflicts>>();
/** The newest party per folder: a closed party hands its late decisions to it. */
const newest = new Map<string, PartyConflicts>();

/** T-51c test hook: how many folders the in-process registries still hold (closed parties must not stay). */
export function conflictRegistrySize(): { owned: number; newest: number } {
  return { owned: owned.size, newest: newest.size };
}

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
  /** T-51c: cases that were open (or decided, not yet live) when the party last stopped. */
  private readonly toResume: { saved: SavedCase; card: ConflictCardView; decided?: Predecided }[] = [];
  private resumed = false;
  /** This party's folder (the in-process registry key). */
  private readonly key: string;
  /** Quick-vote timers (unref'd on close, like the cases'). */
  private readonly voteTimers = new Set<NodeJS.Timeout>();
  /** T-51c: what the last start reloaded (for logs and tests). */
  readonly reloaded = { decisions: 0, open: 0, skipped: 0 };

  private readonly base: PartyConflictsOptions;

  /**
   * The party's hooks. T-51c: once closed, a party that still runs a case
   * (the game's queue waits for it) speaks through the party that now runs
   * its folder (the recreated room): its card, notices, buddy questions,
   * rework offers and Board are the new room's.
   */
  private get o(): PartyConflictsOptions {
    if (!this.closed) return this.base;
    const next = newest.get(this.key);
    return next && next !== this ? next.base : this.base;
  }

  /** True when a closed party's folder is run by a newer, open party in this process (the room was recreated). */
  private taken(): boolean {
    const next = newest.get(this.key);
    return !!next && next !== this && !next.closed;
  }

  /** The closed parties of this process that still hold one of this folder's cases. */
  private holders(): PartyConflicts[] {
    return [...new Set(owned.get(this.key)?.values() ?? [])].filter((h) => h !== this && h.closed);
  }

  constructor(o: PartyConflictsOptions) {
    this.base = o;
    mkdirSync(o.dir, { recursive: true });
    this.now = o.now ?? Date.now;
    // A corrupt parked file is moved aside and logged, never a crash (T-51c).
    this.parking = new ParkingLot(join(o.dir, "parked"), this.now, (l) => this.log(l));
    this.historyFile = join(o.dir, "decisions.jsonl");
    this.key = resolve(o.dir);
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
      notice: (text) => this.o.notice?.(null, "info", text.slice(0, 4000), "conflict"),
      history: (r) => this.record(r),
      offerRework: (ownerId, parked, r) => {
        if (!this.isMember(ownerId)) return;
        try {
          this.o.rework?.(ownerId, parked, r);
        } catch (e) {
          this.log(`rework offer for ${parked.id}: ${(e as Error).message}`);
        }
      },
      parking: this.parking,
      journal: (e) => this.append(e),
      log: (l) => this.log(l),
      // A kept change is announced, recorded and its loser offered a rework only once it is live.
      untilLive: true,
      timeoutMs,
      ...(this.o.now ? { now: this.o.now } : {}),
    });
    this.director = {
      resolve: (c, signal) =>
        this.resolver.resolve(c, signal).catch((e: unknown) => {
          this.failed(c, e);
          throw e;
        }),
      maxDecisionMs: () => this.resolver.maxDecisionMs(),
      settled: (id, how, why) => this.resolver.settled(id, how, why),
    };
    this.reload();
    newest.set(this.key, this);
  }

  /** Cards this party still owns in this process (open, or decided and not final yet). */
  private own(cardId: string, mine: boolean): void {
    let m = owned.get(this.key);
    if (!m) owned.set(this.key, (m = new Map()));
    if (mine) m.set(cardId, this);
    else if (m.get(cardId) === this) m.delete(cardId);
    if (m.size === 0) owned.delete(this.key);
  }

  /** T-51c: a closed party in this process finished a case this party skipped at reload: take its Undo over. */
  private handOver(r: Omit<DecisionRecord, "resolution">): void {
    if (!r.cardId || !r.undoable || r.undoneAt || r.failed) return;
    const card = this.readJournal().cases.get(r.cardId)?.card;
    if (this.resolver.adopt(r, this.parking.loadCase(r.cardId), card)) this.o.changed();
  }

  /** A closed party's final decision: this room shows its card (with Undo when it has one). */
  private handOverCard(r: Omit<DecisionRecord, "resolution">): void {
    if (!r.cardId || this.cards.has(r.cardId)) return;
    const card = this.readJournal().cases.get(r.cardId)?.card;
    if (!card) return;
    this.onCard({ ...card, stage: r.undoneAt ? "undone" : r.by === "timeout" ? "timed-out" : "decided", decided: { pick: r.pick, by: r.by, why: r.why, decisionId: r.id, undoable: false } });
  }

  // ---------------------------------------------------------------- restart (T-51c)

  /**
   * Reads decisions.jsonl (decision records, last line per id wins, and the
   * case journal) and puts back what a restart must not lose: undoable
   * decisions (Undo works, their card is shown again) and open cases
   * (reopened by `resume()` once the party's Board is attached).
   */
  private reload(): void {
    const { records, cases } = this.readJournal();
    const byCard = new Set([...records.values()].flatMap((r) => (r.cardId ? [r.cardId] : [])));
    // The same window as in memory: only the newest 20 decisions (of any kind) may still be undone.
    const all = [...records.values()];
    const recent = new Set(all.slice(-MAX_DECISIONS).map((r) => r.id));
    for (const r of all) {
      if (!r.undoable || r.undoneAt || r.failed) continue;
      if (!recent.has(r.id)) {
        if (r.cardId) this.parking.dropCase(r.cardId);
        continue;
      }
      const saved = r.cardId ? this.parking.loadCase(r.cardId) : undefined;
      const card = r.cardId ? cases.get(r.cardId)?.card : undefined;
      if (this.resolver.adopt(r, saved, card)) this.reloaded.decisions++;
      else {
        this.reloaded.skipped++;
        if (r.cardId) this.parking.dropCase(r.cardId);
        this.log(`restart: decision ${r.id} can't be undone any more (its parked copy is gone)`);
      }
    }
    for (const [cardId, k] of cases) {
      if (k.closed || byCard.has(cardId)) continue;
      // Still running in a closed party of this process: not reopened (its result is handed over).
      const holder = owned.get(this.key)?.get(cardId);
      if (holder && holder !== this) continue;
      const saved = this.parking.loadCase(cardId);
      if (!saved || !k.card) {
        this.reloaded.skipped++;
        this.log(`restart: case ${cardId} has no saved files; it is dropped`);
        this.append({ event: "case-closed", cardId, at: this.now(), why: "its files were lost in a restart" });
        continue;
      }
      this.toResume.push({ saved, card: k.card, ...(k.decided ? { decided: k.decided } : {}) });
      this.reloaded.open++;
    }
    if (this.reloaded.decisions || this.reloaded.open) this.log(`restart: ${this.reloaded.decisions} undoable decision(s) and ${this.reloaded.open} open case(s) reloaded`);
  }

  /**
   * T-51c: reopens the cases that were open when the party stopped (call it
   * once the Board is attached: owners are asked again, with only the time
   * that was left). Safe to call more than once.
   */
  resume(): void {
    if (this.resumed) return;
    this.resumed = true;
    for (const x of this.toResume.splice(0)) void this.resumeOne(x);
  }

  /** Cases still waiting for `resume()`. */
  waitingToResume(): number {
    return this.toResume.length;
  }

  private async resumeOne(x: { saved: SavedCase; card: ConflictCardView; decided?: Predecided }): Promise<void> {
    const c = x.saved.case;
    this.own(x.card.id, true);
    let res: Resolution;
    try {
      res = await this.resolver.resume(x.saved, x.card, x.decided);
    } catch (e) {
      this.failed(c, e);
      // Never left owned by a party that will not finish it.
      this.own(x.card.id, false);
      return;
    }
    const d = res.decision;
    // Kept the live version: already final (its loser was offered a rework).
    if (!d || !this.resolver.isPending(d.id)) return;
    // The kept change (or the merge) lost its queue entry in the restart: it goes through the game's queue again,
    // which is made on the party's first build after the restart (wait for it, for a while).
    const queue = await this.queueSoon();
    if (!queue) return this.resolver.settled(d.id, "failed", "the game was not taking changes after the restart");
    const files: FileMap = new Map(c.changeFiles ?? c.files.map((f) => [f.path, f.change]));
    if ("merged" in res) for (const [f, b] of res.merged) files.set(f, b);
    // It expects the case's files as they were live when the case opened, and its other files on its own base.
    const base: FileMap = new Map(c.changeBase ?? []);
    for (const f of c.files) base.set(f.path, f.live);
    const p: Parked = {
      id: `resume-${d.id}`, taskId: c.change.id, laneId: c.change.laneId, ...(c.change.ownerId ? { ownerId: c.change.ownerId } : {}),
      title: c.change.title, files, base, parkedAt: this.now(), decisionId: d.id, reason: "kept before the party restarted",
    };
    let out: Outcome;
    try {
      out = await queue.restore(p, { id: `${c.change.id}-kept`.slice(0, 64), title: c.change.title });
    } catch (e) {
      out = { status: "rejected", reason: (e as Error).message };
    }
    // "Nothing to bring back": it went live just before the restart.
    if (out.status === "merged" || (out.status === "rejected" && /nothing to bring back/.test(out.reason))) this.resolver.settled(d.id, "live", "after the restart");
    // Lost a new case: that case parked it and offered the rework. Anything else (refused, back to a worker that
    // no longer exists, replaced): failed, so the change is parked for its owner and nothing is lost.
    else this.resolver.settled(d.id, out.status === "conflict-lost" ? "withdrawn" : "failed", (out as { reason?: string }).reason ?? "it did not go live");
    this.o.changed();
  }

  /** The game's queue, waiting up to `queueWaitMs` for it (unref'd: a stopping server never waits on this). */
  private async queueSoon(): Promise<MergeQueue | undefined> {
    const until = this.now() + (this.o.queueWaitMs ?? 10 * 60_000);
    for (;;) {
      const q = this.o.queue();
      // Not stopped by close: the game's queue is shared, so a closed party still finishes what it decided.
      if (q || this.now() >= until) return q;
      await new Promise<void>((r) => setTimeout(r, this.o.queuePollMs ?? 1000).unref());
    }
  }

  /** decisions.jsonl: the newest record per decision id, and each case's journal. */
  private readJournal(): {
    records: Map<string, Omit<DecisionRecord, "resolution">>;
    cases: Map<string, { card?: ConflictCardView; decided?: Predecided; closed?: boolean }>;
  } {
    const records = new Map<string, Omit<DecisionRecord, "resolution">>();
    const cases = new Map<string, { card?: ConflictCardView; decided?: Predecided; closed?: boolean }>();
    if (!existsSync(this.historyFile)) return { records, cases };
    for (const line of readFileSync(this.historyFile, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let x: (Omit<DecisionRecord, "resolution"> & { event?: undefined }) | CaseEvent;
      try {
        x = JSON.parse(line);
      } catch {
        // A torn last line (crash mid-write) is skipped.
        continue;
      }
      if (!x || typeof x !== "object") continue;
      if (x.event) {
        const k = cases.get(x.cardId) ?? {};
        if (x.event === "case-open") k.card = x.card;
        else if (x.event === "case-decided") k.decided = { pick: x.pick, by: x.by, why: x.why };
        else k.closed = true;
        cases.set(x.cardId, k);
      } else if (typeof x.id === "string" && x.pick) {
        records.set(x.id, x);
      }
    }
    return { records, cases };
  }

  private append(e: CaseEvent): void {
    if (e.event === "case-open") this.own(e.cardId, true);
    else if (e.event === "case-closed") this.own(e.cardId, false);
    try {
      appendFileSync(this.historyFile, `${JSON.stringify(e)}\n`);
    } catch (err) {
      this.log(`case journal: ${(err as Error).message}`);
    }
  }

  /** A case that threw after its card went up: close the card so nobody waits on it. */
  private failed(c: ConflictCase, e: unknown): void {
    this.log(`case ${c.change.id} vs ${c.live.id} failed: ${(e as Error)?.message ?? e}`);
    for (const [id, card] of this.cards) {
      if (card.decided || card.stage === "undone" || card.sides[0]!.taskId !== c.change.id || card.sides[1]!.taskId !== c.live.id) continue;
      this.release(id);
      this.append({ event: "case-closed", cardId: id, at: this.now(), why: `the case failed: ${(e as Error)?.message ?? e}`.slice(0, 400) });
      this.parking.dropCase(id);
      this.cards.delete(id);
      this.lines.delete(`${c.change.id}\n${c.live.id}`);
      this.resolver.dropCard(id);
    }
    this.o.notice?.(null, "warn", "The Director couldn't settle a clash between two lanes; that change goes back to its lane to be redone.", "conflict");
    this.o.changed();
    // Its card may already be gone: release any card of this case this party still owns.
    for (const [cardId, holder] of owned.get(this.key) ?? []) {
      if (holder !== this) continue;
      const k = this.readJournal().cases.get(cardId)?.card;
      if (k && k.sides[0]?.taskId === c.change.id && k.sides[1]?.taskId === c.live.id) this.own(cardId, false);
    }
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
   * The party's agents closed: nothing is decided for the friends. Open
   * questions stay open, never answered for anyone. If the room is
   * recreated in this process, the new party takes them over (its friends
   * see the card and answer it; T-51c). With no new room, the case ends on
   * its timeout (the Director's pick, undoable), never as a made-up owner
   * answer or vote.
   */
  close(): void {
    this.closed = true;
    // Open questions stay open (never answered for anyone): a room recreated in this process takes them over.
    // With no new room they just end on the case's timeout.
    // T-51c: open cases go on for the game's queue, but never keep a stopping process alive.
    this.resolver.detach();
    for (const t of this.voteTimers) t.unref();
    // A closed party leaves the registry (its open cases keep it only until they end).
    if (newest.get(this.key) === this) newest.delete(this.key);
  }

  /** Timers of this party's open cases and votes that keep the process alive (0 after close). */
  refTimers(): number {
    return this.resolver.refTimers() + [...this.voteTimers].filter((t) => t.hasRef()).length;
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
    // T-51c: a case a closed party of this process still runs shows here (the room was recreated).
    const theirs = this.closed ? [] : this.holders().flatMap((h) => h.openViews());
    const mine = this.ownSession();
    return theirs.length ? [...mine, ...theirs].slice(-MAX_CARDS) : mine;
  }

  /** Open cards (as the session shows them) of a closed party, for the room that took over. */
  private openViews(): ConflictCard[] {
    return [...this.cards.values()].filter((c) => !c.decided && c.stage !== "undone").map((c) => this.view(c));
  }

  private ownSession(): ConflictCard[] {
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
    return !this.closed && this.holders().some((h) => h.wants(memberId));
  }

  /**
   * A chat line from a member who is being asked. Only a short, whole
   * answer counts ("mine", "keep theirs", "either is fine", "the mix",
   * "Ana's"); a question or a longer line goes to the buddy as usual, so
   * chat never decides a clash by accident. Votes are card-only.
   */
  hear(memberId: string, text: string): boolean {
    if (this.hearOwn(memberId, text)) return true;
    return !this.closed && this.holders().some((h) => h.hearOwn(memberId, text));
  }

  private hearOwn(memberId: string, text: string): boolean {
    const pickOf = (card: ConflictCardView, side?: "change" | "live"): CardPick | undefined => answerOf(text, card, side);
    // The newest open card first: that is the question the buddy asked last (spot-check of PR 89, gap B).
    for (const [cardId, w] of [...this.waits].reverse()) {
      const card = this.cards.get(cardId);
      if (!card || card.stage === "vote") continue;
      const owner = w.owners.get(memberId);
      const leader = w.leader?.id === memberId;
      if (!owner && !leader) continue;
      const pick = pickOf(card, owner?.side);
      if (!pick || (pick === "either" && !owner)) continue;
      if (this.pickOwn(memberId, cardId, pick).ok) return true;
    }
    return false;
  }

  /** A pick on a card (`conflict-pick`): an owner's answer, the leader's pick, or a vote. */
  pick(memberId: string, cardId: string, pick: CardPick): { ok: boolean; note?: string } {
    if (this.closed) return { ok: false, note: "The party's agents are closed; the Director's pick applies at the timeout." };
    // A card a closed party of this process still runs (the room was recreated): its questions are answered here.
    if (!this.cards.has(cardId)) {
      const h = this.holders().find((x) => x.cards.has(cardId));
      if (h) return h.pickOwn(memberId, cardId, pick);
    }
    return this.pickOwn(memberId, cardId, pick);
  }

  private pickOwn(memberId: string, cardId: string, pick: CardPick): { ok: boolean; note?: string } {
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
    // A decision a closed party of this process still holds (not yet live, or mid-handover) is undone through it.
    if (!this.closed && !this.resolver.decisions.some((d) => d.id === decisionId)) {
      const h = this.holders().find((x) => x.resolver.decisions.some((d) => d.id === decisionId));
      if (h) return h.undoOwn(memberId, decisionId);
    }
    return this.undoOwn(memberId, decisionId);
  }

  private async undoOwn(memberId: string, decisionId: string): Promise<{ ok: boolean; note?: string }> {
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
    // The case journal lines (T-51c) are not decisions.
    return [...this.readJournal().records.values()];
  }

  /** A member left: their open questions count as "either" (the leader's: no pick). */
  memberLeft(memberId: string): void {
    if (!this.closed) for (const h of this.holders()) h.memberLeft(memberId);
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
        // Their vote goes too (spot-check of PR 89, gap A).
        w.vote.picks.delete(memberId);
        w.answered.delete(memberId);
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
    if (this.closed && !this.taken()) return this.unanswered<OwnerAnswer>(signal, "either");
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
    if (this.closed && !this.taken()) return this.unanswered<ConflictPick | undefined>(signal, undefined);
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
    if (this.closed && !this.taken()) return this.unanswered<Record<string, ConflictPick>>(signal, {});
    const card = this.cards.get(q.cardId);
    const w = this.waitsFor(q.cardId);
    const left = card ? card.deadlineAt - this.now() - 1000 : 0;
    const ms = Math.max(0, Math.min(this.o.voteMs ?? 60_000, left));
    return new Promise((resolve) => {
      const picks = new Map<string, ConflictPick>();
      let timer: NodeJS.Timeout | undefined;
      const done = () => {
        clearTimeout(timer);
        if (timer) this.voteTimers.delete(timer);
        signal?.removeEventListener("abort", done);
        if (w.vote?.picks === picks) w.vote = undefined;
        resolve(Object.fromEntries(picks));
      };
      w.vote = { voters: voters.filter((m) => this.isMember(m)), picks, done };
      timer = setTimeout(done, ms);
      // A closed party's vote (asked through the recreated room) never holds the process either.
      if (this.closed) timer.unref();
      this.voteTimers.add(timer);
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
    // A final decision with nothing left to undo no longer needs its case's files (T-51c).
    if (r.cardId && (!r.undoable || r.undoneAt || r.failed)) this.parking.dropCase(r.cardId);
    if (r.cardId) {
      this.own(r.cardId, false);
      // A closed party's late decision belongs to the party that now runs this folder.
      const next = newest.get(this.key);
      if (this.closed && next && next !== this) {
        next.handOver(rest);
        next.handOverCard(rest);
      }
    }
    // Old decisions leave memory (the history file keeps them); they can't be undone after that.
    const ds = this.resolver.decisions;
    let shown = false;
    for (const d of ds.slice(0, Math.max(0, ds.length - MAX_DECISIONS))) {
      if (this.undoing.has(d.id) || !this.resolver.forget(d.id)) continue;
      this.owners.delete(d.id);
      // The history says so too, so a restart does not bring its Undo back (T-51c).
      if (d.undoable && !d.undoneAt && !d.failed) {
        const { resolution: _x, ...rest } = d;
        try {
          appendFileSync(this.historyFile, `${JSON.stringify({ ...rest, undoable: false })}\n`);
        } catch (e) {
          this.log(`decision history: ${(e as Error).message}`);
        }
      }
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
