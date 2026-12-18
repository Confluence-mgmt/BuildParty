/**
 * The Director's side of a lane disagreement (T-23, reworked by T-51 to
 * follow the spec: "lane owner wins inside their lane; across lanes the
 * Director asks both, then the leader or a vote decides").
 *
 *   0. Two lanes edited the same file in separate places: merged, nobody is
 *      asked (a clean merge).
 *   1. Otherwise the Director posts a conflict card ("Ana wants X, Ben wants
 *      Y", with demo frames when there are any) and both owners' buddies ask
 *      their friend. Both pick the same version (or one doesn't mind): done.
 *   2. They disagree: leader mode, the leader decides; everyone (and
 *      inspire) mode, a quick group vote. The Director may offer a merged
 *      version as a third option. A tied or empty vote takes the Director's
 *      pick.
 *   3. No decision before the host's timeout (default 3 min): the Director's
 *      recommendation applies, announced, and reversible with one tap.
 *   4. The losing version is parked, never deleted; its owner's buddy offers
 *      to rework it as a new task. Every decision is recorded.
 *
 * There is no "the live version wins" fallback any more: every outcome has a
 * decision record, and whatever lost is in the parking lot.
 */
import { randomUUID } from "node:crypto";
import { merge3 } from "./merge3.ts";
import { ParkingLot, type SavedCase } from "./parking.ts";
import type {
  ConflictCase, ConflictPick, ConflictResolver, DecidedBy, DecisionRecord, FileMap, Outcome, OwnerAnswer, Parked, Resolution,
} from "./types.ts";

export type { OwnerAnswer } from "./types.ts";

export interface OwnerQuestion {
  /** One plain sentence the buddy can relay as is. */
  text: string;
  /** The asked owner's own task, and the other one. */
  mine: { taskId: string; title: string };
  theirs: { taskId: string; title: string };
  files: string[];
  /** True when the Director offers a merged version ("merged" is a valid answer). */
  mergedOffered?: boolean;
  /** The conflict card this question belongs to. */
  cardId?: string;
}

/** The question the leader or the group answers (by version, not by side). */
export interface ConflictQuestion {
  cardId: string;
  text: string;
  options: { pick: ConflictPick; label: string }[];
  recommended: ConflictPick;
}

/** The Director's recommendation (a model in production: server/agents/director/src/conflict.ts). */
export interface Recommendation {
  pick: ConflictPick;
  why: string;
  /** A merged version of the conflicting files: offered as a third option. */
  merged?: FileMap;
}

export interface Recommender {
  recommend(c: ConflictCase): Promise<Recommendation>;
}

/** The party's decision rules, read when a case opens. */
export interface PartyRules {
  mode: "everyone" | "leader" | "inspire";
  leaderId?: string;
  /** Members who vote in everyone mode. */
  members: string[];
  /** Host setting: how long until the Director's pick applies. Default 3 min. */
  timeoutMs?: number;
}

export type CardStage = "asking-owners" | "leader" | "vote" | "decided" | "timed-out" | "undone";

/** The Board's conflict card (app/web/party/src/components/ConflictCard.tsx renders it). */
export interface ConflictCardView {
  id: string;
  /** "Ana wants "Faster hero", Ben wants "Slower hero"." */
  text: string;
  files: string[];
  sides: { pick: "change" | "live"; ownerId?: string; name: string; title: string; taskId: string; frame?: string }[];
  options: { pick: ConflictPick; label: string }[];
  recommended: ConflictPick;
  recommendedWhy: string;
  stage: CardStage;
  /** When the Director's pick applies (ms since epoch). */
  deadlineAt: number;
  decided?: { pick: ConflictPick; by: DecidedBy; why: string; decisionId: string; undoable: boolean };
}

export interface DirectorResolverOptions {
  /** Ask a lane owner (through their buddy). Owners "director" or unknown are not asked. */
  ask: (ownerId: string, q: OwnerQuestion, signal?: AbortSignal) => Promise<OwnerAnswer>;
  /** The party's mode, leader and members. Without it: owners, then the Director's pick (undoable). */
  party?: () => PartyRules;
  /** Leader mode: the leader picks a version (undefined: no answer). */
  leaderPick?: (leaderId: string, q: ConflictQuestion, signal?: AbortSignal) => Promise<ConflictPick | undefined>;
  /** Everyone mode: a quick group vote (the Board's vote session). Returns each voter's pick. */
  vote?: (q: ConflictQuestion, voters: string[], signal?: AbortSignal) => Promise<Record<string, ConflictPick>>;
  /** The Director's pick. Default: keep the live version (the other is parked). */
  recommender?: Recommender;
  /** Before and after frames (image URLs) for the card, when there are any. */
  frames?: (c: ConflictCase) => Promise<{ change?: string; live?: string }>;
  /** A member's display name. Default: the id. */
  name?: (memberId: string) => string;
  /** Posts or updates the conflict card on the Board (same id = same card). */
  card?: (card: ConflictCardView) => void;
  /** A Board notice for each decision. */
  notice?: (text: string) => void;
  /** Every decision, for the task history and the recipe page. */
  history?: (r: DecisionRecord) => void;
  /** The losing owner's buddy offers to rework the parked version as a new task. */
  offerRework?: (ownerId: string, parked: Parked, r: DecisionRecord) => void;
  /** Where losing versions go. Default: an in-memory lot. */
  parking?: ParkingLot;
  /**
   * T-51b: hold the history entry, the notice, the Undo and the rework offer
   * of a decision that keeps the waiting change (or a merge) until the queue
   * says it went live (`settled`). If it fails its gates, the decision is
   * recorded as failed, the live version stays, and the change's owner is
   * offered the rework instead. Off by default (T-51's behaviour).
   */
  untilLive?: boolean;
  /** T-51c: every case opening and decision, for a restart (see CaseEvent). */
  journal?: (e: CaseEvent) => void;
  log?: (line: string) => void;
  /** Default timeout when PartyRules has none. Default 3 min. */
  timeoutMs?: number;
  /**
   * How long the Director's pick and the demo frames may take before the
   * owners are asked (they get the rest of the timeout). Default a quarter
   * of the timeout, at most 30 s. Late: the pick is "keep live", no merged option.
   */
  prepMs?: number;
  /** Deprecated (T-23): per-owner wait. The case timeout covers it now. */
  answerTimeoutMs?: number;
  now?: () => number;
}

/**
 * T-51c: the case journal (the party appends it to decisions.jsonl next to
 * the decision records), so a restarted party can reopen a case with the
 * time it had left, or finish a decision whose kept change was not live yet.
 */
export type CaseEvent =
  | { event: "case-open"; cardId: string; at: number; card: ConflictCardView }
  | { event: "case-decided"; cardId: string; at: number; decisionId: string; pick: ConflictPick; by: DecidedBy; why: string }
  | { event: "case-closed"; cardId: string; at: number; why: string };

/** A decision a restarted party already made, to finish without asking again. */
export interface Predecided {
  pick: ConflictPick;
  by: DecidedBy;
  why: string;
}

export const DEFAULT_CONFLICT_TIMEOUT_MS = 3 * 60_000;
const newId = (kind: string) => `${kind}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;

const DEFAULT_RECOMMENDER: Recommender = {
  recommend: async () => ({ pick: "live", why: "players already have it and it passed the checks" }),
};

export class DirectorResolver implements ConflictResolver {
  readonly decisions: DecisionRecord[] = [];
  readonly cards = new Map<string, ConflictCardView>();
  readonly parking: ParkingLot;
  private undoing = new Set<string>();
  /** T-51c: decisions whose loser was already offered a rework (exactly one offer per decision). */
  private offered = new Set<string>();
  /** T-51c: the open cases' timers (unref'd by `detach`, so a stopping process never waits on them). */
  private timers = new Set<NodeJS.Timeout>();
  private detached = false;
  /** T-51b: decisions waiting for their kept change to go live, by decision id. */
  private pending = new Map<string, { record: DecisionRecord; reason: string; undo?: Parked; card?: ConflictCardView; undoable: boolean }>();
  /** Each decision's case (undo parks the version it replaces). */
  private cases = new Map<string, ConflictCase>();
  private readonly now: () => number;

  constructor(private readonly o: DirectorResolverOptions) {
    this.parking = o.parking ?? new ParkingLot();
    this.now = o.now ?? Date.now;
  }

  /**
   * `signal` (T-51c): the queue stopped waiting for this case (its own
   * timeout, or the change left the queue). The case closes at once and its
   * decision is recorded as withdrawn: nobody is told it was kept, nobody is
   * offered a rework (the queue already sent the change back to its lane).
   */
  resolve(c: ConflictCase, signal?: AbortSignal): Promise<Resolution> {
    return this.run(c, signal);
  }

  /**
   * T-51c: a restarted party reopens a case from its saved files and card:
   * same card, same deadline, so the friends get only the time that was
   * left (none left: the Director's pick applies at once). With `decided`,
   * the decision was already made before the restart and is finished as is.
   */
  resume(saved: SavedCase, card: ConflictCardView, decided?: Predecided): Promise<Resolution> {
    return this.run(saved.case, undefined, { card, ...(saved.merged ? { merged: saved.merged } : {}), ...(decided ? { decided } : {}) });
  }

  /**
   * T-51c: puts a decision made before a restart back (from the history
   * file), so its one-tap Undo still works. Needs its parked copy; with its
   * saved case, the undo also parks the version it replaces. Returns false
   * when it can't be undone (already undone, failed, its parked copy gone).
   */
  adopt(record: Omit<DecisionRecord, "resolution">, saved?: SavedCase, card?: ConflictCardView): boolean {
    if (this.decisions.some((d) => d.id === record.id)) return false;
    if (!record.undoable || record.undoneAt || record.failed || !record.undo || !this.parking.get(record.undo)) return false;
    if (record.pick === "merged" && !saved?.merged) return false;
    const resolution: Resolution = record.pick === "merged" ? { merged: saved!.merged!, reason: record.why } : { winner: record.pick, reason: record.why };
    const r: DecisionRecord = { ...record, parked: [...record.parked], answers: { ...record.answers }, resolution };
    resolution.decision = r;
    this.decisions.push(r);
    this.offered.add(r.id);
    if (saved) this.cases.set(r.id, saved.case);
    if (card) this.repost({ ...card, stage: r.by === "timeout" ? "timed-out" : "decided", decided: { pick: r.pick, by: r.by, why: r.why, decisionId: r.id, undoable: true } });
    return true;
  }

  private async run(c: ConflictCase, signal?: AbortSignal, from?: { card: ConflictCardView; merged?: FileMap; decided?: Predecided }): Promise<Resolution> {
    const files = c.files.map((f) => f.path);
    const shown = files.join(", ");
    const clean = from ? undefined : cleanMerge(c);
    if (clean) {
      const reason = `"${c.change.title}" and "${c.live.title}" both edit ${shown} in different places: the Director merged them`;
      return this.finish(c, { pick: "merged", by: "clean-merge", why: reason, merged: clean, answers: {}, undoable: false, ...(signal?.aborted ? { withdrawn: "the queue stopped waiting for it" } : {}) });
    }

    const id = from?.card.id ?? newId("conflict");
    const rules = this.o.party?.();
    const fullMs = rules?.timeoutMs ?? this.o.timeoutMs ?? DEFAULT_CONFLICT_TIMEOUT_MS;
    // A resumed case keeps its deadline: only the time that was left.
    const timeoutMs = from ? Math.max(0, from.card.deadlineAt - this.now()) : fullMs;
    const prepMs = Math.min(this.o.prepMs ?? Math.min(30_000, fullMs / 4), timeoutMs);
    // Tells the buddies, the leader's prompt and the vote that the case is closed.
    const closed = new AbortController();
    const deadlineAt = from?.card.deadlineAt ?? this.now() + timeoutMs;
    let timer: NodeJS.Timeout | undefined;
    // Not unref'd: an open case is real work the process waits for.
    const deadline = new Promise<"timeout">((r) => (timer = this.track(setTimeout(() => r("timeout"), timeoutMs))));
    let onAbort: (() => void) | undefined;
    const gaveUp = new Promise<"gave-up">((r) => {
      if (!signal) return;
      if (signal.aborted) return r("gave-up");
      signal.addEventListener("abort", (onAbort = () => r("gave-up")), { once: true });
    });
    try {
      // The Director's pick and the frames get a short window, together, so the friends keep most of the time.
      type Frames = { change?: string; live?: string };
      const none: Frames = {};
      let prepTimer: NodeJS.Timeout | undefined;
      const prepDone = new Promise<"timeout">((r) => (prepTimer = this.track(setTimeout(() => r("timeout"), prepMs))));
      // A resumed case keeps the Director's pick it had (and its merged version).
      const kept: Promise<Recommendation> | undefined = from ? Promise.resolve({ pick: from.card.recommended, why: from.card.recommendedWhy, ...(from.merged ? { merged: from.merged } : {}) }) : undefined;
      const [rec, got] = await Promise.all([
        kept ?? race(this.recommend(c), prepDone),
        race<Frames>(this.o.frames?.(c).catch(() => none) ?? Promise.resolve(none), prepDone),
      ]).finally(() => this.untrack(prepTimer));
      const recommendation: Recommendation = rec === "timeout" ? { pick: "live", why: "players already have it and it passed the checks" } : rec;
      const merged = recommendation.merged && recommendation.merged.size ? recommendation.merged : undefined;
      if (recommendation.pick === "merged" && !merged) recommendation.pick = "live";
      const name = (m?: string) => (m && m !== "director" ? (this.o.name?.(m) ?? m) : "the Director");
      const frames: Frames = got === "timeout" ? none : got;
      const options: ConflictCardView["options"] = [
        { pick: "change", label: `"${c.change.title}" (${name(c.change.ownerId)})` },
        { pick: "live", label: `"${c.live.title}" (${name(c.live.ownerId)})` },
        ...(merged ? [{ pick: "merged" as const, label: "the Director's merged version (a bit of both)" }] : []),
      ];
      const card: ConflictCardView = {
        id,
        text: `${name(c.change.ownerId)} wants "${c.change.title}", ${name(c.live.ownerId)} wants "${c.live.title}". Both change ${shown}.`,
        files,
        sides: [
          { pick: "change", ownerId: c.change.ownerId, name: name(c.change.ownerId), title: c.change.title, taskId: c.change.id, ...(frames.change ? { frame: frames.change } : {}) },
          { pick: "live", ownerId: c.live.ownerId, name: name(c.live.ownerId), title: c.live.title, taskId: c.live.id, ...(frames.live ? { frame: frames.live } : {}) },
        ],
        options,
        recommended: recommendation.pick,
        recommendedWhy: recommendation.why,
        stage: "asking-owners",
        deadlineAt,
      };
      if (!from) {
        // T-51c: the case's files and card are saved, so a restart can finish it.
        try {
          this.parking.saveCase(id, { case: c, ...(merged ? { merged } : {}) });
        } catch (e) {
          this.o.log?.(`[director] could not save case ${id}: ${(e as Error).message}`);
        }
        this.o.journal?.({ event: "case-open", cardId: id, at: this.now(), card: structuredClone(card) });
      }
      this.post(card);
      const question: ConflictQuestion = { cardId: id, text: card.text, options, recommended: recommendation.pick };

      const answers: Record<string, OwnerAnswer> = {};
      const timedOut = { pick: recommendation.pick, by: "timeout" as const, why: `nobody decided in ${minutes(fullMs)}, so the Director's pick applies (${recommendation.why}); one tap undoes it` };
      // Nothing to ask: decided before the restart, or no time left (nobody is asked for a case already over).
      const decided = from?.decided ?? (timeoutMs <= 0 ? "timeout" : await Promise.race([this.decide(c, card, question, rules, answers, !!merged, recommendation, closed.signal), deadline, gaveUp]));
      const withdrawn = decided === "gave-up" || signal?.aborted;
      const d = decided === "timeout" ? timedOut
        : decided === "gave-up" ? { pick: recommendation.pick, by: "director" as const, why: "nobody had decided when the change went back to its lane" }
        : decided;
      return this.finish(c, {
        ...d,
        ...(withdrawn ? { withdrawn: "the queue stopped waiting for the decision" } : {}),
        answers: { ...answers },
        ...(merged ? { merged } : {}),
        recommended: recommendation.pick,
        undoable: d.by === "timeout" || d.by === "director",
        card,
        ...(rules?.leaderId ? { leaderId: rules.leaderId } : {}),
      });
    } finally {
      this.untrack(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
      closed.abort();
    }
  }

  /**
   * T-51c: the party's agents closed. Open cases go on (the game's queue
   * outlives the agents and still waits for them), but their own timers no
   * longer keep the process alive (the queue's wait is the queue's), and the
   * restarted party reopens the case from its journal.
   */
  detach(): void {
    this.detached = true;
    for (const t of this.timers) t.unref();
  }

  /** Timers of open cases that still keep the process alive (0 once detached). */
  refTimers(): number {
    return [...this.timers].filter((t) => t.hasRef()).length;
  }

  private track(t: NodeJS.Timeout): NodeJS.Timeout {
    if (this.detached) t.unref();
    this.timers.add(t);
    return t;
  }

  private untrack(t: NodeJS.Timeout | undefined): void {
    if (!t) return;
    clearTimeout(t);
    this.timers.delete(t);
  }

  /**
   * T-51b: drops a decision from memory (its record, case and card). A live
   * party calls it for old decisions so it does not keep every case's file
   * bytes (the parking lot still keeps its parked versions in memory); the
   * forgotten decision can no longer be undone.
   */
  forget(decisionId: string): boolean {
    // A decision still waiting for its change to go live stays.
    if (this.pending.has(decisionId)) return false;
    const i = this.decisions.findIndex((d) => d.id === decisionId);
    const cardId = this.decisions[i]?.cardId ?? [...this.cards.values()].find((c) => c.decided?.decisionId === decisionId)?.id;
    if (i >= 0) this.decisions.splice(i, 1);
    this.cases.delete(decisionId);
    this.offered.delete(decisionId);
    for (const [id, c] of this.cards) if (c.decided?.decisionId === decisionId) this.cards.delete(id);
    if (cardId) this.parking.dropCase(cardId);
    return true;
  }

  /** Drops a card that never got a decision (its case failed). */
  dropCard(cardId: string): void {
    const c = this.cards.get(cardId);
    if (c && !c.decided) this.cards.delete(cardId);
  }

  /** The longest a case can take (the queue waits at least this long). */
  maxDecisionMs(): number {
    return this.o.party?.().timeoutMs ?? this.o.timeoutMs ?? DEFAULT_CONFLICT_TIMEOUT_MS;
  }

  /**
   * One tap: undoes a decision by sending the version it parked back through
   * the queue (`submit`, usually `(p) => queue.restore(p)`), which rebases and
   * gates it like any change. The decision only counts as undone once that
   * change is live; otherwise it stays undoable and the tap can be retried.
   */
  async undo(decisionId: string, submit: (p: Parked) => Promise<Outcome>): Promise<Outcome> {
    const r = this.decisions.find((d) => d.id === decisionId);
    if (!r) throw new Error(`no decision ${decisionId}`);
    if (!r.undo) throw new Error(`decision ${decisionId} has nothing to undo`);
    if (r.undoneAt) throw new Error(`decision ${decisionId} was already undone`);
    if (this.pending.has(decisionId)) throw new Error("Undo is available once the kept version is live");
    if (!r.undoable) throw new Error(`decision ${decisionId} was made by ${r.by}, not the Director: it has no undo`);
    if (this.undoing.has(decisionId)) throw new Error(`decision ${decisionId} is being undone`);
    const p = this.parking.get(r.undo);
    if (!p) throw new Error(`parked version ${r.undo} is missing`);
    this.undoing.add(decisionId);
    try {
      const out = await submit(p);
      if (out.status !== "merged") {
        this.o.notice?.(`Couldn't undo yet: ${(out as { reason?: string }).reason ?? out.status}. The other version is still parked; try again.`);
        return out;
      }
      r.undoneAt = this.now();
      this.parking.recover(r.undo, "undo");
      // The version the undo replaced is parked too: an undo loses nothing either.
      const c = this.cases.get(decisionId);
      if (c) {
        const side = r.pick === "change" ? "change" : "live";
        const files: FileMap = side === "change" ? (c.changeFiles ?? new Map(c.files.map((f) => [f.path, f.change]))) : new Map(c.files.map((f) => [f.path, f.live]));
        if (r.pick === "merged" && "merged" in r.resolution) for (const [f, b] of r.resolution.merged) files.set(f, b);
        const who = side === "change" ? c.change : c.live;
        const kept = this.parking.park({
          taskId: who.id, laneId: who.laneId, ...(who.ownerId ? { ownerId: who.ownerId } : {}),
          title: r.pick === "merged" ? "the merged version" : who.title, files, base: afterUndo(p, files), decisionId, reason: `undone: ${r.why}`,
        });
        r.parked.push(kept.id);
      }
      const card = [...this.cards.values()].find((x) => x.decided?.decisionId === decisionId);
      if (card) this.post({ ...card, stage: "undone" });
      this.o.notice?.(`Undone: "${p.title}" is back in the game.`);
      this.o.history?.(r);
      return out;
    } finally {
      this.undoing.delete(decisionId);
    }
  }

  private async recommend(c: ConflictCase): Promise<Recommendation> {
    try {
      return await (this.o.recommender ?? DEFAULT_RECOMMENDER).recommend(c);
    } catch {
      return DEFAULT_RECOMMENDER.recommend(c);
    }
  }

  private async decide(
    c: ConflictCase, card: ConflictCardView, q: ConflictQuestion, rules: PartyRules | undefined,
    answers: Record<string, OwnerAnswer>, mergedOffered: boolean, rec: Recommendation, signal: AbortSignal,
  ): Promise<{ pick: ConflictPick; by: DecidedBy; why: string; votes?: Record<string, ConflictPick> }> {
    const files = card.files;
    const shown = files.join(", ");
    // T-51c: a side with no owner (or the Director's own lane) has nobody to agree for it: "unowned", never consent.
    const ask = async (owner: string | undefined, mine: { id: string; title: string }, theirs: { id: string; title: string }): Promise<OwnerAnswer | "unowned"> => {
      if (!owner || owner === "director") return "unowned";
      const oq: OwnerQuestion = {
        text: `"${mine.title}" and "${theirs.title}" both change ${shown}. Which version should the game keep: yours, theirs${mergedOffered ? ", the Director's mix of both" : ""}, or either?`,
        mine: { taskId: mine.id, title: mine.title },
        theirs: { taskId: theirs.id, title: theirs.title },
        files,
        mergedOffered,
        cardId: card.id,
      };
      const a = await this.o.ask(owner, oq, signal).catch(() => "either" as const);
      const ok: OwnerAnswer = a === "merged" && !mergedOffered ? "either" : a;
      answers[owner] = ok;
      return ok;
    };
    const sameOwner = !!c.change.ownerId && c.change.ownerId === c.live.ownerId;
    const [fromChange, fromLive] = await Promise.all([
      ask(c.change.ownerId, c.change, c.live),
      sameOwner ? Promise.resolve("either" as const) : ask(c.live.ownerId, c.live, c.change),
    ]);
    const unowned = fromChange === "unowned" ? "change" : fromLive === "unowned" ? "live" : undefined;
    const a = fromChange === "unowned" ? undefined : asPick(fromChange, "change");
    const b = fromLive === "unowned" ? undefined : asPick(fromLive, "live");
    // Nobody with a say minded (both sides unowned counts too): the Director's pick, undoable.
    const nobody = { pick: rec.pick, by: "director" as const, why: `${unowned ? "nobody with a say minded" : "neither owner minded"}, so the Director's pick applies (${rec.why}); one tap undoes it` };
    let clash = "the owners disagreed";
    if (unowned) {
      const said = a ?? b;
      if (!said) return nobody;
      // The one owner gave way to the lane with no owner: nobody objects.
      if (said === unowned) return { pick: said, by: "owners", why: "its owner gave way to the other lane, which has no owner" };
      // "Mine" (or the mix) against a side nobody speaks for is not an agreement: the leader or the group decides.
      clash = "the other lane has no owner to agree";
    } else {
      if (a && b && a === b) return { pick: a, by: "owners", why: "both owners picked it" };
      if (a && !b) return { pick: a, by: "owners", why: "its owner picked it and the other didn't mind" };
      if (b && !a) return { pick: b, by: "owners", why: "its owner picked it and the other didn't mind" };
      if (!a && !b) return nobody;
    }

    // The owners disagree (or one side has nobody to agree): the party's mode decides, read now
    // (the leader or the members may have changed since the case opened; spot-check of PR 89, gap A).
    rules = this.o.party?.() ?? rules;
    if (!rules) return { pick: rec.pick, by: "director", why: `${clash} and the party has no leader or vote set up, so the Director picked (${rec.why}); one tap undoes it` };
    if (rules.mode === "leader" && rules.leaderId) {
      const leader = rules.leaderId;
      // The leader is one of the owners: their answer is the leader's decision.
      const own = leader === c.change.ownerId ? a : leader === c.live.ownerId ? b : undefined;
      if (own) return { pick: own, by: "leader", why: `${clash} and ${this.nameOf(leader)} leads, so their pick stands` };
      this.post({ ...card, stage: "leader" });
      const p = await this.o.leaderPick?.(leader, q, signal).catch(() => undefined);
      if (p && q.options.some((o) => o.pick === p)) return { pick: p, by: "leader", why: `${clash} and ${this.nameOf(leader)} (the leader) picked it` };
      return { pick: rec.pick, by: "director", why: `${clash} and the leader didn't pick, so the Director picked (${rec.why}); one tap undoes it` };
    }
    // Everyone and inspire: a quick group vote.
    this.post({ ...card, stage: "vote" });
    const votes: Record<string, ConflictPick> = (await this.o.vote?.(q, rules.members, signal).catch(() => ({}))) ?? {};
    const valid: Record<string, ConflictPick> = Object.fromEntries(
      Object.entries(votes).filter(([m, p]) => rules.members.includes(m) && q.options.some((o) => o.pick === p)),
    );
    const count = new Map<ConflictPick, number>();
    for (const p of Object.values(valid)) count.set(p, (count.get(p) ?? 0) + 1);
    const best = Math.max(0, ...count.values());
    const top = [...count].filter(([, n]) => n === best).map(([p]) => p);
    if (best > 0 && top.length === 1) return { pick: top[0]!, by: "vote", why: `${clash} and the group voted for it (${best} of ${Object.keys(valid).length})`, votes: valid };
    // T-51c: a tie or no votes is the Director's pick, so one tap undoes it (Loomio/Discourse: no quorum, no binding outcome).
    const tie = best > 0 ? (top.includes(rec.pick) ? rec.pick : top[0]!) : rec.pick;
    return { pick: tie, by: "director", why: best > 0 ? `the vote was tied, so the Director's pick broke it (${rec.why}); one tap undoes it` : `nobody voted, so the Director's pick applies (${rec.why}); one tap undoes it`, votes: valid };
  }

  private finish(
    c: ConflictCase,
    d: {
      pick: ConflictPick; by: DecidedBy; why: string; answers: Record<string, OwnerAnswer>; merged?: FileMap;
      recommended?: ConflictPick; undoable: boolean; card?: ConflictCardView; leaderId?: string; votes?: Record<string, ConflictPick>;
      /** T-51c: the queue stopped waiting: recorded, never announced or offered. */
      withdrawn?: string;
    },
  ): Resolution {
    const shown = c.files.map((f) => f.path).join(", ");
    const id = newId("decision");
    const pick = d.pick === "merged" && !d.merged ? "live" : d.pick;
    const keptTitle = pick === "live" ? c.live.title : pick === "change" ? c.change.title : "the merged version";
    const reason = d.by === "clean-merge" ? d.why : `"${c.change.title}" and "${c.live.title}" both change ${shown}: the Director kept ${pick === "merged" ? keptTitle : `"${keptTitle}"`} (${d.why})`;
    const resolution: Resolution = pick === "merged" ? { merged: d.merged!, reason } : { winner: pick, reason };

    // Park what loses. A merge parks both sides (undo goes back to the live one).
    const parked: Parked[] = [];
    // What each file will hold after this decision (what a parked version expects to replace).
    const after = new Map<string, Buffer | null>(c.files.map((f) => [f.path, pick === "live" ? f.live : pick === "change" ? f.change : (d.merged?.get(f.path) ?? f.live)]));
    const baseFor = (side: "change" | "live"): FileMap => {
      const b: FileMap = new Map(after);
      // The queued change's other files: still on its own base.
      if (side === "change") for (const [f, x] of c.changeFiles ?? []) if (!b.has(f)) b.set(f, c.changeBase?.get(f) ?? null);
      return b;
    };
    const park = (side: "change" | "live", why: string) => {
      const p = this.parking.park({
        taskId: side === "change" ? c.change.id : c.live.id,
        laneId: side === "change" ? c.change.laneId : c.live.laneId,
        ...((side === "change" ? c.change.ownerId : c.live.ownerId) ? { ownerId: (side === "change" ? c.change.ownerId : c.live.ownerId)! } : {}),
        title: side === "change" ? c.change.title : c.live.title,
        files: side === "change" ? (c.changeFiles ?? new Map(c.files.map((f) => [f.path, f.change]))) : new Map(c.files.map((f) => [f.path, f.live])),
        base: baseFor(side),
        decisionId: id,
        reason: why,
      });
      parked.push(p);
      return p;
    };
    let undo: Parked | undefined;
    if (pick === "live") undo = park("change", reason);
    else if (pick === "change") undo = park("live", reason);
    else if (d.by !== "clean-merge") {
      undo = park("live", reason);
      park("change", reason);
    }

    const record: DecisionRecord = {
      id, at: this.now(), change: c.change.id, live: c.live.id, files: c.files.map((f) => f.path),
      pick, by: d.by, why: d.why, answers: d.answers, parked: parked.map((p) => p.id),
      ...(undo ? { undo: undo.id } : {}),
      undoable: d.undoable && !!undo,
      ...(d.recommended ? { recommended: d.recommended } : {}),
      ...(d.leaderId ? { leaderId: d.leaderId } : {}),
      ...(d.votes ? { votes: d.votes } : {}),
      ...(d.card ? { cardId: d.card.id } : {}),
      resolution,
    };
    resolution.decision = record;
    this.decisions.push(record);
    this.cases.set(id, c);
    if (d.card) this.o.journal?.({ event: "case-decided", cardId: d.card.id, at: record.at, decisionId: id, pick, by: d.by, why: d.why });
    // T-51b: a kept change (or merge) still has to pass its gates; the decision is final only once it is live.
    const wait = this.o.untilLive && pick !== "live" && !d.withdrawn;
    const undoable = record.undoable;
    if (wait) record.undoable = false;
    // Until it is live the card does not promise an Undo.
    const shownWhy = wait ? d.why.replace(/[;,]? one tap undoes it/, "") : d.why;
    const card = d.card ? { ...d.card, stage: d.by === "timeout" ? ("timed-out" as const) : ("decided" as const), decided: { pick, by: d.by, why: shownWhy, decisionId: id, undoable: record.undoable } } : undefined;
    if (card) this.post(card);
    if (d.withdrawn) {
      this.withdraw(record, undo, card, d.withdrawn);
      return resolution;
    }
    if (wait) {
      this.pending.set(id, { record, reason, ...(undo ? { undo } : {}), ...(card ? { card } : {}), undoable });
      return resolution;
    }
    this.announce(record, reason, undo);
    return resolution;
  }

  /** The decision is final: notice, history, and the losing owner's buddy offers a rework. */
  private announce(record: DecisionRecord, reason: string, undo: Parked | undefined): void {
    // The reason may already say it inside (a timeout's why does): say it once, at the end.
    const text = record.undoable ? reason.replace(/[;,]? one tap undoes it/i, "") : reason;
    this.o.notice?.(text + (record.undoable ? ". One tap undoes it." : "."));
    this.o.history?.(record);
    if (record.pick !== "merged" && undo?.ownerId && undo.ownerId !== "director") this.offer(undo.ownerId, undo, record);
  }

  /** T-51c: at most one rework offer per decision, whichever path makes it. */
  private offer(ownerId: string, parked: Parked, record: DecisionRecord): void {
    if (this.offered.has(record.id)) return;
    this.offered.add(record.id);
    this.o.offerRework?.(ownerId, parked, record);
  }

  /**
   * The decision never took effect (the change left the queue before or
   * while it went live): recorded and its card corrected, never announced,
   * nobody offered a rework.
   */
  private withdraw(r: DecisionRecord, undo: Parked | undefined, card: ConflictCardView | undefined, why: string): void {
    r.undoable = false;
    r.failed = { at: this.now(), why };
    r.why = `${r.why.replace(/[;,]? one tap undoes it/, "")}; then it was set aside before going live (${why})`;
    // A live side parked as the undo copy is in fact still live.
    if (r.pick !== "live" && undo && !this.parking.get(undo.id)?.recovered) this.parking.recover(undo.id, "restore");
    if (card?.decided) this.repost({ ...card, decided: { ...card.decided, why: r.why, undoable: false } });
    this.o.history?.(r);
  }

  /** T-51b: true while a decision waits for its kept change to go live. */
  isPending(decisionId: string): boolean {
    return this.pending.has(decisionId);
  }

  /**
   * T-51b: how a decision that kept the waiting change ended (the queue
   * calls it once per decision). live: final now (notice, history, Undo,
   * the loser's rework offer). failed: its gates or the world refused it;
   * the record says so, the game keeps what it had, and the change is
   * parked for its own owner to rework. withdrawn: it left another way (a
   * newer change for the task, back to its worker, decided again): the
   * record says so, nobody is offered a rework.
   */
  settled(decisionId: string, how: "live" | "failed" | "withdrawn", why: string): void {
    const p = this.pending.get(decisionId);
    if (!p) return;
    this.pending.delete(decisionId);
    if (how === "live") {
      p.record.undoable = p.undoable;
      if (p.card?.decided) this.repost({ ...p.card, decided: { ...p.card.decided, why: p.record.why, undoable: p.undoable } });
      return this.announce(p.record, p.reason, p.undo);
    }
    const r = p.record;
    const c = this.cases.get(r.id);
    if (how === "withdrawn") return this.withdraw(r, p.undo, p.card, why);
    r.undoable = false;
    r.failed = { at: this.now(), why };
    r.why = `${r.why.replace(/[;,]? one tap undoes it/, "")}; but the kept version did not go live (${why}), so the game keeps what it had`;
    // The live side parked as the undo copy is in fact still live.
    if (p.undo && !this.parking.get(p.undo.id)?.recovered) this.parking.recover(p.undo.id, "restore");
    if (p.card?.decided) this.repost({ ...p.card, decided: { ...p.card.decided, why: r.why, undoable: false } });
    this.o.history?.(r);
    this.o.notice?.(`The version the group kept didn't pass its checks (${why}), so the game keeps what it had.`);
    // The change that failed is parked for its own owner to rework.
    if (c && c.change.ownerId && c.change.ownerId !== "director") {
      const files: FileMap = c.changeFiles ?? new Map(c.files.map((f) => [f.path, f.change]));
      const parked = this.parking.park({
        taskId: c.change.id, laneId: c.change.laneId, ownerId: c.change.ownerId, title: c.change.title,
        files, base: new Map(c.files.map((f) => [f.path, f.live])), decisionId: r.id, reason: `kept but failed its checks: ${why}`,
      });
      r.parked.push(parked.id);
      this.offer(c.change.ownerId, parked, r);
    }
  }

  /** Updates a decided card (only the resolver's own corrections use it). */
  private repost(card: ConflictCardView): void {
    this.cards.set(card.id, card);
    this.o.card?.(card);
  }

  private post(card: ConflictCardView): void {
    const was = this.cards.get(card.id);
    // A decided card only changes to "undone" (a late owner answer or vote after a timeout is ignored).
    if (was?.decided && card.stage !== "undone") return;
    this.cards.set(card.id, card);
    this.o.card?.(card);
  }

  private nameOf(m: string): string {
    return this.o.name?.(m) ?? m;
  }
}

/**
 * What each file holds once an undo went live: the restored bytes for its
 * files, and this version's own bytes for the rest (they stayed live). A file
 * that differs later is a conflict when this version is restored, never an
 * overwrite.
 */
function afterUndo(restored: Parked, files: FileMap): FileMap {
  const b: FileMap = new Map(files);
  for (const [f, x] of restored.files) b.set(f, x);
  return b;
}

/** An owner's answer as the version it picks. */
function asPick(a: OwnerAnswer, own: "change" | "live"): ConflictPick | undefined {
  if (a === "either") return undefined;
  if (a === "merged") return "merged";
  return a === "mine" ? own : own === "change" ? "live" : "change";
}

/** Every file merges with no overlapping hunk: the merged files, else undefined. */
function cleanMerge(c: ConflictCase): FileMap | undefined {
  const merged: FileMap = new Map();
  const text = (b: Buffer | null) => (b === null ? null : b.toString("utf8"));
  for (const f of c.files) {
    const m = isText(f.base) && isText(f.live) && isText(f.change) ? merge3(text(f.base), text(f.live), text(f.change)) : { ok: false as const };
    if (!m.ok) return undefined;
    merged.set(f.path, Buffer.from(m.text, "utf8"));
  }
  return merged;
}

function isText(b: Buffer | null): boolean {
  return b === null || !b.subarray(0, 8000).includes(0);
}

function race<T>(p: Promise<T>, deadline: Promise<"timeout">): Promise<T | "timeout"> {
  return Promise.race([p, deadline]);
}

function minutes(ms: number): string {
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;
}
