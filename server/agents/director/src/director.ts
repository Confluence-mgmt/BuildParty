// The Director (T-13): runs the ideate phase for the whole party, in every
// group mode, from Board events. It never deletes or edits cards or votes; it
// only adds cards, merges, tallies, posts status lines and, once the group has
// a winner, writes GameSoul.md and moves the party to realize.
//
// Everything is re-derived from the Board on each event, so a mode switch,
// a restart (T-15) or a member leaving just re-runs the same checks.
import { candidates, linkValues, score } from "@buildparty/board";
import { DIRECTOR, type BoardState, type Card, type CardLink, type PartyMode } from "@buildparty/protocol";
import { withCost } from "../../../budget/src/registry.ts";
import {
  counterPitches,
  validateCounters,
  foldInHeuristic,
  inspirePitches,
  mergeHeuristic,
  validatePitches,
  validatePlan,
  VIBE_CHIPS,
  type PitchIn,
  type PitchOut,
} from "./merge.ts";
import type { DirectorModel } from "./model.ts";
import { promisesParked, splitAddOns, writeGameSoul } from "./soul.ts";
import { cardSafe, clip, LINE_MAX, TITLE_MAX } from "./text.ts";
import { realTimers, type BoardEvent, type DirectorLink, type DirectorResult, type Stage, type Timers } from "./types.ts";

/** Default waits [guess: long enough to type a pitch or vote on a phone; the host can always skip]. */
export const DEFAULT_TIMEOUTS = { pitchMs: 5 * 60_000, voteMs: 3 * 60_000, reviewMs: 5 * 60_000 };

export interface DirectorOptions {
  link?: DirectorLink;
  /** Folder that holds game folders (the repo's games/ in production). */
  gamesRoot: string;
  /** Opus; undefined uses the built-in merge, pitches and wording. */
  model?: DirectorModel;
  timers?: Timers;
  timeouts?: Partial<typeof DEFAULT_TIMEOUTS>;
  /** Called when the group has a game (T-15 hands it to the Producer). */
  onDone?: (result: DirectorResult) => void | Promise<void>;
  log?: (line: string) => void;
}

const isVibe = (c: Card) => c.authorId === DIRECTOR && c.kind === "idea" && linkValues(c, "vibe").length > 0;
const vibeIdOf = (c: Card) => linkValues(c, "vibe")[0];

export class Director {
  stage: Stage = "idle";
  /** The mode the current stage was started for. */
  mode?: PartyMode;
  /** Cards in the open vote (everyone and inspire). */
  voteIds: string[] = [];
  round = 1;
  /** Leader mode: the leader's base pitch. */
  baseId?: string;
  /** Inspire mode: the vibe the group picked. */
  vibeId?: string;
  result?: DirectorResult;
  /** Last error from writing the GameSoul, for the room to show. */
  error?: string;

  private link?: DirectorLink;
  private timers: Timers;
  private timeouts: typeof DEFAULT_TIMEOUTS;
  private timer?: unknown;
  private timedOut = false;
  /** Bumped on every new wait: a timer or skip from an older wait does nothing. */
  private epoch = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private o: DirectorOptions) {
    this.link = o.link;
    this.timers = o.timers ?? realTimers;
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...o.timeouts };
  }

  attach(link: DirectorLink): void {
    this.link = link;
  }

  // ------------------------------------------------------------ public entry points

  /** Board events after every accepted action (T-15 dispatches them, including the Director's own). */
  onBoardEvents(events: BoardEvent[]): Promise<void> {
    return this.serial(async () => {
      for (const e of events) {
        if (e.type === "phase-started") {
          if (e.phase === "ideate") await this.start();
          else this.stop(e.phase === "realize" && this.stage === "done" ? "done" : "idle");
        } else if (e.type === "mode-set" && this.board().party.phase === "ideate" && this.stage !== "done") {
          // Cards and votes stay; the new mode picks up from what is on the Board.
          await this.start();
        }
      }
      await this.advance();
    });
  }

  /** The host (or the leader, in leader mode) ends the current wait now. False if not allowed or nothing to skip. */
  skip(actorId: string): Promise<boolean> {
    // The skip is for the wait the host sees now, not a later one (a model call may be in flight).
    const epoch = this.epoch;
    return this.serial(async () => {
      const s = this.board();
      const allowed = actorId === s.party.hostId || (s.party.mode === "leader" && actorId === s.party.leaderId);
      if (!allowed || this.stage === "idle" || this.stage === "done") return false;
      if (this.stage === "failed") {
        // Retry writing the GameSoul for the same winner.
        const id = this.voteIds[0];
        this.stage = "vote";
        await this.finish(id);
        return true;
      }
      return this.expire(epoch);
    });
  }

  /** Wait until nothing is queued. */
  async idle(): Promise<void> {
    for (;;) {
      const c = this.chain;
      await c.catch(() => undefined);
      if (c === this.chain) return;
    }
  }

  close(): void {
    this.clearTimer();
  }

  // ------------------------------------------------------------ plumbing

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    // T-32b: the Director's model calls go on the party's budget meter.
    const partyId = this.link?.partyId;
    const next = this.chain.catch(() => undefined).then(() => withCost({ partyId, agent: "director" }, fn));
    this.chain = next;
    return next;
  }

  private get l(): DirectorLink {
    if (!this.link) throw new Error("Director: no link yet (call attach(link) first)");
    return this.link;
  }

  private board(): BoardState {
    return this.l.board();
  }

  private act(action: string, input: unknown) {
    const r = this.l.act(action, input);
    if (!r.ok) this.o.log?.(`[director] ${action} refused: ${r.error.code} ${r.error.message}`);
    return r;
  }

  private lastStatus?: string;

  /** The Director's status line on the Board. Only posted when it changes (a status event wakes us again). */
  private status(text: string, pct?: number): void {
    const line = clip(text, 280);
    if (line === this.lastStatus) return;
    this.lastStatus = line;
    const p = pct ?? ({ idle: 0, collect: 10, review: 40, vibes: 30, vote: 60, failed: 90, done: 100 } as Record<Stage, number>)[this.stage];
    this.act("pushStatus", { agent: DIRECTOR, text: line, pct: p });
  }

  private addCard(kind: "pitch" | "idea", title: string, oneLine: string, links: CardLink[]): string | undefined {
    const r = this.act("addCard", { authorId: DIRECTOR, kind, title: clip(title, TITLE_MAX), oneLine: clip(oneLine, LINE_MAX), links: links.slice(0, 20) });
    if (!r.ok) return undefined;
    const e = r.events.find((x) => x.type === "card-added");
    return e && e.type === "card-added" ? e.cardId : undefined;
  }

  private merge(parentIds: string[], title: string, oneLine: string): string | undefined {
    const r = this.act("mergeCards", { authorId: DIRECTOR, cardIds: parentIds, title: clip(title, TITLE_MAX), oneLine: clip(oneLine, LINE_MAX) });
    if (!r.ok) return undefined;
    const e = r.events.find((x) => x.type === "cards-merged");
    return e && e.type === "cards-merged" ? e.cardId : undefined;
  }

  private arm(ms: number): void {
    this.clearTimer();
    this.timedOut = false;
    const epoch = ++this.epoch;
    this.timer = this.timers.set(() => {
      void this.serial(() => this.expire(epoch));
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
    this.epoch++;
  }

  private stop(stage: Stage): void {
    this.clearTimer();
    this.stage = stage;
  }

  /** A wait ran out (or the host skipped it): move on with what is on the Board. */
  private async expire(epoch: number): Promise<boolean> {
    if (epoch !== this.epoch || this.stage === "idle" || this.stage === "done" || this.stage === "failed") return false;
    this.timedOut = true;
    this.clearTimer();
    await this.advance();
    return true;
  }

  private name(memberId: string): string {
    return this.board().members.find((m) => m.id === memberId)?.name ?? (memberId === DIRECTOR ? "the Director" : memberId);
  }

  private connectedIds(s = this.board()): string[] {
    return s.members.filter((m) => m.connected).map((m) => m.id);
  }

  private card(id: string | undefined, s = this.board()): Card | undefined {
    return id ? s.cards.find((c) => c.id === id) : undefined;
  }

  private pitchIn(c: Card): PitchIn {
    return { id: c.id, author: this.name(c.authorId), title: c.title, oneLine: c.oneLine };
  }

  // ------------------------------------------------------------ the stage machine

  /** (Re)start the ideate phase in the Board's current mode, reusing what is already there. */
  private async start(): Promise<void> {
    const s = this.board();
    this.clearTimer();
    this.timedOut = false;
    this.mode = s.party.mode;
    this.voteIds = [];
    this.round = 1;
    this.baseId = undefined;
    if (this.mode === "everyone") {
      // Director merges still on the Board (e.g. switching back) are reused as the vote.
      const open = candidates(s).filter((c) => c.authorId === DIRECTOR && c.kind === "merged");
      if (open.length >= 2) return this.openVote(open.map((c) => c.id));
      this.stage = "collect";
      this.arm(this.timeouts.pitchMs);
      this.status("Waiting for everyone's pitch. The host can skip the wait.");
    } else if (this.mode === "leader") {
      this.stage = "collect";
      this.arm(this.timeouts.pitchMs);
      this.status(`Waiting for ${this.name(s.party.leaderId ?? s.party.hostId)}'s pitch, the base for this game.`);
    } else {
      this.stage = "vibes";
      if (!s.cards.some(isVibe)) {
        for (const v of VIBE_CHIPS) this.addCard("idea", `Vibe: ${v.title}`, v.oneLine, [{ kind: "vibe", value: v.id }]);
      }
      this.arm(this.timeouts.voteMs);
      this.status("Pick a vibe: +1 the one that pulls you most.");
    }
  }

  private async advance(): Promise<void> {
    if (!this.link) return;
    const s = this.board();
    if (s.party.phase !== "ideate") return;
    if (this.stage === "idle") return this.start().then(() => this.advanceOnce());
    return this.advanceOnce();
  }

  private async advanceOnce(): Promise<void> {
    switch (this.stage) {
      case "collect":
        return this.mode === "leader" ? this.leaderCollect() : this.everyoneCollect();
      case "review":
        return this.leaderReview();
      case "vibes":
        return this.vibesVote();
      case "vote":
        return this.groupVote();
      default:
        return;
    }
  }

  // ------------------------------------------------------------ everyone pitches

  private memberPitches(s = this.board()): Card[] {
    const members = new Set(s.members.map((m) => m.id));
    return s.cards.filter((c) => c.kind === "pitch" && members.has(c.authorId));
  }

  private async everyoneCollect(): Promise<void> {
    const s = this.board();
    const pitches = this.memberPitches(s);
    const authors = new Set(pitches.map((c) => c.authorId));
    const waiting = this.connectedIds(s).filter((id) => !authors.has(id));
    if (waiting.length && !this.timedOut) return;
    if (!pitches.length) {
      // Nobody pitched before the wait ran out: keep waiting rather than invent a game.
      this.timedOut = false;
      this.arm(this.timeouts.pitchMs);
      this.status("No pitches yet. Tell your buddy one sentence about a game you'd like.");
      return;
    }
    // T-32b solo mode: a party of one gets the Director's counter-pitches to vote against.
    if (s.members.length === 1) return this.soloCounter(pitches[pitches.length - 1]);
    if (pitches.length === 1) return this.finish(pitches[0].id);

    const ins = pitches.map((c) => this.pitchIn(c));
    let plan = null;
    if (this.o.model) {
      try {
        plan = validatePlan(await this.o.model.merge({ pitches: ins }), ins.map((p) => p.id));
      } catch (e) {
        this.o.log?.(`[director] merge model failed, using the built-in merge: ${(e as Error).message}`);
      }
    }
    plan ??= mergeHeuristic(ins);
    for (const n of plan.notes) {
      this.addCard("idea", n.kind === "overlap" ? "Overlap" : "Conflict", n.text, n.cardIds.map((id): CardLink => ({ kind: "card", value: id })));
    }
    const ids = plan.merged.map((m) => this.merge(m.parentIds, m.title, m.oneLine)).filter((x): x is string => !!x);
    if (ids.length === 0) return this.finish(pitches[0].id);
    if (ids.length === 1) return this.finish(ids[0]);
    return this.openVote(ids);
  }

  // ------------------------------------------------------------ solo (T-32b)

  /** The Director's counter-pitches to a solo friend's pitch (on the Board, so a restart reuses them). */
  private counters(baseId: string, kind: "pitch" | "idea", s = this.board()): Card[] {
    return s.cards.filter((c) => c.authorId === DIRECTOR && c.kind === kind && linkValues(c, "card").includes(baseId) && (kind === "pitch" || c.title.startsWith("Counter-pitch")));
  }

  /** Two counter-pitches: the model's when it gives two good ones, else the built-in twists. */
  private async counterOuts(base: Card): Promise<PitchOut[]> {
    let outs: PitchOut[] | null = null;
    if (this.o.model?.counter) {
      try {
        outs = validateCounters(await this.o.model.counter({ pitch: this.pitchIn(base) }), this.pitchIn(base));
      } catch (e) {
        this.o.log?.(`[director] counter model failed, using built-in counter-pitches: ${(e as Error).message}`);
      }
    }
    return outs ?? counterPitches(this.pitchIn(base));
  }

  /** Everyone mode, party of one: the friend's pitch against 2 counter-pitches, in a vote. */
  private async soloCounter(base: Card): Promise<void> {
    const soloId = base.authorId;
    let ids = this.counters(base.id, "pitch").map((c) => c.id);
    if (ids.length < 2) {
      const outs = await this.counterOuts(base);
      for (const p of outs.slice(0, 2 - ids.length)) {
        const id = this.addCard("pitch", p.title, p.oneLine, [{ kind: "card", value: base.id }, { kind: "member", value: soloId }]);
        if (id) ids.push(id);
      }
    }
    if (!ids.length) return this.finish(base.id);
    this.openVote([base.id, ...ids]);
    const titles = [base.id, ...ids].map((id) => this.card(id)?.title ?? id);
    this.status(`Building solo, so I'm playing the other friends: 2 counter-pitches. +1 the game you want (${titles.join(" / ")}).`);
  }

  // ------------------------------------------------------------ group vote (everyone, inspire)

  private openVote(ids: string[], round = 1): void {
    this.stage = "vote";
    this.voteIds = ids;
    this.round = round;
    this.arm(this.timeouts.voteMs);
    const titles = ids.map((id) => this.card(id)?.title ?? id);
    this.status(`${round > 1 ? "Runoff! " : ""}Vote: +1 the game you want (${titles.join(" / ")}).`);
  }

  private votedAll(ids: string[], voters: string[], s = this.board()): boolean {
    const cards = ids.map((id) => this.card(id, s)).filter((c): c is Card => !!c);
    return voters.every((m) => cards.some((c) => c.votes[m] !== undefined));
  }

  private async groupVote(): Promise<void> {
    const s = this.board();
    if (!this.votedAll(this.voteIds, this.connectedIds(s), s) && !this.timedOut) return;
    this.timedOut = false;
    const r = this.act("tally", { cardIds: this.voteIds, round: this.round });
    if (!r.ok) return this.finish(this.voteIds[0]);
    const e = r.events.find((x) => x.type === "tally");
    const outcome = e && e.type === "tally" ? e.outcome : undefined;
    if (!outcome) return;
    switch (outcome.kind) {
      case "winner":
        return this.finish(outcome.cardId);
      case "runoff":
        return this.openVote(outcome.cardIds, this.round + 1);
      case "leader-decides":
        // Group votes only run in everyone and inspire mode (a switch to leader mode restarts in collect).
        return this.finish(outcome.cardIds[0]);
      case "no-votes":
        // Nobody voted before the wait ran out: the first card on the Board wins [guess, so a vote always ends].
        return this.finish(outcome.cardIds[0]);
    }
  }

  // ------------------------------------------------------------ inspire us

  private async vibesVote(): Promise<void> {
    const s = this.board();
    const vibes = s.cards.filter(isVibe);
    if (!this.votedAll(vibes.map((c) => c.id), this.connectedIds(s), s) && !this.timedOut) return;
    this.timedOut = false;
    // Same rules as the Board's tally for a round-2 tie: most votes, then the host's +1, then board order.
    const best = Math.max(...vibes.map(score));
    const tied = vibes.filter((c) => score(c) === best);
    const pick = tied.find((c) => c.votes[s.party.hostId] === 1) ?? tied[0];
    this.vibeId = vibeIdOf(pick);
    const vibe = VIBE_CHIPS.find((v) => v.id === this.vibeId) ?? VIBE_CHIPS[0];

    let pitches: PitchOut[] | null = null;
    if (this.o.model) {
      try {
        const ideas = s.cards.filter((c) => c.authorId !== DIRECTOR && (c.kind === "idea" || c.kind === "pitch")).map((c) => ({ title: c.title, oneLine: c.oneLine }));
        pitches = validatePitches(await this.o.model.inspire({ vibe: { id: vibe.id, label: vibe.oneLine }, ideas }));
      } catch (e) {
        this.o.log?.(`[director] inspire model failed, using built-in pitches: ${(e as Error).message}`);
      }
    }
    pitches ??= inspirePitches(vibe.id);
    const ids = pitches
      .map((p) => this.addCard("pitch", p.title, p.oneLine, [{ kind: "card", value: pick.id }, { kind: "vibe", value: vibe.id }]))
      .filter((x): x is string => !!x);
    if (!ids.length) return;
    this.openVote(ids);
  }

  // ------------------------------------------------------------ one leader

  private leaderId(s = this.board()): string {
    return s.party.leaderId ?? s.party.hostId;
  }

  private async leaderCollect(): Promise<void> {
    const s = this.board();
    const leaderId = this.leaderId(s);
    const own = s.cards.filter((c) => c.kind === "pitch" && c.authorId === leaderId);
    if (!own.length) {
      if (this.timedOut) {
        this.timedOut = false;
        this.arm(this.timeouts.pitchMs);
        this.status(`Still waiting for ${this.name(leaderId)}'s pitch.`);
      }
      return;
    }
    // The leader's +1 picks among their own pitches; otherwise their latest.
    this.baseId = (own.find((c) => c.votes[leaderId] === 1) ?? own[own.length - 1]).id;
    // T-32b solo mode: a leader on their own gets 2 counter-pitches to take a twist from (+1) or pass (-1).
    if (s.members.length === 1 && this.counters(this.baseId, "idea").length < 2) {
      const base = this.card(this.baseId)!;
      for (const p of (await this.counterOuts(base)).slice(0, 2 - this.counters(this.baseId, "idea").length)) {
        this.addCard("idea", `Counter-pitch: ${p.title}`, p.oneLine, [{ kind: "card", value: base.id }, { kind: "member", value: leaderId }]);
      }
    }
    this.stage = "review";
    this.arm(this.timeouts.reviewMs);
    await this.leaderReview();
  }

  /** Other members' pitches, ideas and fix cards for their worries: what the leader accepts or rejects. */
  private suggestions(s = this.board()): Card[] {
    const leaderId = this.leaderId(s);
    const members = new Set(s.members.map((m) => m.id));
    const fixFor = new Set(s.cards.filter((c) => c.authorId === DIRECTOR && c.title.startsWith("Answer ")).flatMap((c) => linkValues(c, "card")));
    const out: Card[] = [];
    for (const c of s.cards) {
      if (c.id === this.baseId) continue;
      if (c.authorId === DIRECTOR) {
        if (c.kind === "idea" && c.title.startsWith("Answer ")) out.push(c);
        // T-32b: the Director's counter-pitches to a solo leader's base.
        else if (this.baseId && c.kind === "idea" && c.title.startsWith("Counter-pitch") && linkValues(c, "card").includes(this.baseId)) out.push(c);
        continue;
      }
      if (c.authorId === leaderId || !members.has(c.authorId)) continue;
      if (c.kind === "pitch" || c.kind === "idea") out.push(c);
      else if (c.kind === "objection" && !fixFor.has(c.id)) {
        // Objections can't be voted on (Board rule), so the leader votes on a fix card that answers it.
        const id = this.addCard("idea", `Answer ${this.name(c.authorId)}'s worry`, `Keep the base, but fix this: ${c.oneLine}`, [{ kind: "card", value: c.id }, { kind: "member", value: leaderId }]);
        const fix = this.card(id);
        if (fix) out.push(fix);
      }
    }
    return out;
  }

  private async leaderReview(): Promise<void> {
    const s0 = this.board();
    const base = this.card(this.baseId, s0);
    if (!base) {
      this.stage = "collect";
      return this.leaderCollect();
    }
    const list = this.suggestions(s0);
    const s = this.board();
    const leaderId = this.leaderId(s);
    const fresh = list.map((c) => this.card(c.id, s)!).filter(Boolean);
    const undecided = fresh.filter((c) => c.votes[leaderId] === undefined);
    // Everyone else gets a say first: a card of their own, or a vote on the base.
    const spoke = new Set([...s.cards.map((c) => c.authorId), ...Object.keys(base.votes)]);
    const quiet = this.connectedIds(s).filter((id) => id !== leaderId && !spoke.has(id));
    if ((undecided.length || quiet.length) && !this.timedOut) {
      this.status(
        undecided.length
          ? `${this.name(leaderId)}: +1 a suggestion to take it, -1 to pass (${undecided.length} left).`
          : `Any add-ons or worries for ${this.name(leaderId)}? Tell your buddy, or +1 the pitch as it is.`,
      );
      return;
    }
    this.timedOut = false;
    // The leader's vote decides each suggestion, whatever the others voted; no vote is a pass.
    const accepted = fresh.filter((c) => c.votes[leaderId] === 1);
    if (!accepted.length) return this.finish(base.id, []);
    // T-15b: an accepted add-on that GameSoul parks in Later (scope creep, or a
    // fourth mechanic) stays a parent of the merged card but is not folded into
    // its wording, so the pitch never promises it.
    const { parked } = splitAddOns(accepted);
    const folded = accepted.filter((c) => !parked.some((p) => p.id === c.id));
    let card: PitchOut | null = null;
    if (this.o.model && folded.length) {
      try {
        const r = (await this.o.model.foldIn({ base: this.pitchIn(base), accepted: folded.map((c) => this.pitchIn(c)) })) as { title?: unknown; oneLine?: unknown } | null;
        const title = cardSafe(r?.title, TITLE_MAX);
        const line = cardSafe(r?.oneLine, LINE_MAX);
        // A model line that still names a parked add-on falls back to the built-in wording.
        const others = [base.oneLine, ...folded.map((c) => `${c.title} ${c.oneLine}`)];
        if (title && line && !promisesParked(line, parked, others)) card = { title, oneLine: line };
      } catch (e) {
        this.o.log?.(`[director] fold-in model failed, using built-in wording: ${(e as Error).message}`);
      }
    }
    card ??= foldInHeuristic(this.pitchIn(base), folded.map((c) => this.pitchIn(c)));
    const id = this.merge([base.id, ...accepted.map((c) => c.id)], card.title, card.oneLine);
    return this.finish(id ?? base.id, accepted);
  }

  // ------------------------------------------------------------ the winner

  private async finish(winnerId: string, addOns?: Card[]): Promise<void> {
    this.clearTimer();
    const s = this.board();
    const winner = this.card(winnerId, s);
    if (!winner) return;
    this.stage = "done";
    const parents = (winner.parentIds ?? []).map((id) => this.card(id, s)).filter((c): c is Card => !!c);
    this.status(`The group picked "${clip(winner.title, 120)}". Writing the game's soul...`, 90);
    try {
      const used = addOns ?? parents;
      const out = await writeGameSoul({
        winner,
        addOns: used,
        base: parents.find((p) => !used.some((a) => a.id === p.id)),
        vibeId: this.vibeId,
        gamesRoot: this.o.gamesRoot,
        briefModel: this.o.model?.brief,
      });
      this.result = { winnerId, slug: out.slug, gameDir: out.gameDir, files: out.files };
    } catch (e) {
      // Should not happen (the flow's own draft always validates); stay in ideate so the host can retry.
      this.error = (e as Error).message;
      this.stage = "failed";
      this.voteIds = [winnerId];
      this.status(`Could not write the game's soul: ${clip(this.error, 120)}. The host can skip to retry.`, 90);
      return;
    }
    const host = this.board().party.hostId;
    this.act("startPhase", { actorId: host, phase: "realize" });
    this.status(`"${clip(winner.title, 100)}" it is. GameSoul.md is in games/${this.result.slug}. On to realize.`, 100);
    await this.o.onDone?.(this.result);
  }
}
