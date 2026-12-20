// Realize together: the group answers T-06's realize questions as quick votes,
// votes a look from the Art Director's three options, gets lanes and a plan
// from the Producer, claims lanes, approves the plan, and the plan goes to the
// harness. Code decides; models only write options and plans (both checked).
//
// T-15 wires it: `vote`/`lock` from chat or buttons, `tick()` every second,
// `onMemberLeft` after the room's `leave`, and `approve`/`reject` from the
// client's approve-plan message.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DIRECTOR, type BoardState, type PartyMode } from "@buildparty/protocol";
import { FlowSession, isDefaultAnswer, kitOf, matchOption, STEP_ORDER, type Question, type StepId } from "../../../flow/src/engine.ts";
import { findIp, oneLine } from "../../../flow/src/guard.ts";
import { kitBySlug } from "../../../flow/src/kits.ts";
import type { FlowModel } from "../../../flow/src/model.ts";
import { buildPlan, OUTPUT_DIR, renderGameSoul, renderStyleBible } from "../../../flow/src/outputs.ts";
import { nearestStyle, stylesFor } from "../../../flow/src/style.ts";
import type { BuildPlan, GameSoul, StyleBible } from "../../../flow/src/types.ts";
import { validate } from "../../../flow/src/schema.ts";
import { carryDirectorLines } from "./handoff.ts";
import { boardTaskId, HarnessAdapter, laneAgent, type HarnessOutcome, type HarnessRunner, type TaskRecord } from "./adapter.ts";
import { existsSync, readFileSync } from "node:fs";
import { admitted, budgets, meteredRunner, withCost } from "../../../budget/src/index.ts";
import { aboutTime, buildMinutes, plural, resetDate } from "../../../budget/src/words.ts";
import { chatAsks, partyActions } from "../../buddy/src/asks.ts";
import { readConsent } from "../../buddy/src/words.ts";
import { scopeLog } from "./scope.ts";
import { ArtDirector, presetOption, type ArtDirectorModel, type StyleFrame, type StyleFrameProvider, type StyleOption } from "./art-director.ts";
import { Producer, type MemberInterest, type PartyPlan, type ProducerModel } from "./producer.ts";
import type { ActionResult, IdeateResult, RealizeEvent, RealizeLink, Settled } from "./types.ts";

/** T-47: the Board record of a finished harness run. */
type HarnessAdapterRecord = (taskId: string, r: HarnessOutcome) => TaskRecord | undefined;

export const REALIZE_STEPS: StepId[] = ["kit", "controls", "artStyle", "audioMood", "players", "target"];
/** T-38: asked after the target question, only when the group picked Roblox. */
export const ROBLOX_REALIZE_STEP: StepId = "robloxKit";
const IDEATE_STEPS = STEP_ORDER.filter((s) => !REALIZE_STEPS.includes(s) && s !== ROBLOX_REALIZE_STEP);

export type Stage = "idle" | "questions" | "approval" | "revising" | "approved" | "building" | "built";

export interface RealizeOptions {
  link: RealizeLink;
  /** Absolute path of the game folder; files go to <gameDir>/.buildparty/. */
  gameDir: string;
  /** Repo-relative game path for plan.json, e.g. games/glow-caves. */
  game: string;
  ideate: IdeateResult;
  /** memberId -> what they said they like doing (from their buddy). */
  interests?: Record<string, string>;
  flowModel?: FlowModel;
  artDirector?: ArtDirectorModel;
  frames?: StyleFrameProvider;
  producer?: ProducerModel;
  /** Per question; a timeout takes the default for everyone who has not voted. */
  timeoutMs?: number;
  now?: () => number;
  /** The harness; without it the plan is approved but nothing is queued. */
  /** T-47: record (the Board's changes and evidence for a finished task) and onPaused (AI building is paused) go to the adapter. */
  harness?: { runner: HarnessRunner; outDir: string; record?: HarnessAdapterRecord; onPaused?: (r: HarnessOutcome) => void };
  onEvent?: (e: RealizeEvent) => void;
  /**
   * T-38: a remix keeps its original's engine. With a Roblox original the
   * target question settles to Roblox and the Roblox kit question to the
   * original's kit, without a vote (the game folder is already that project).
   */
  keep?: { engine: "roblox"; kit?: string };
}

interface Ballot {
  key: string;
  /** What to hand the flow: an option id or the member's own words. */
  value: string;
  label: string;
}

interface Open {
  question: Question;
  options: { id: string; label: string }[];
  deadline: number;
  votes: Map<string, Ballot>;
}

export interface VoteReply {
  ok: boolean;
  note?: string;
  /** UI-4: a notice code for the client (lockPlan: not-ready or not-allowed). */
  code?: string;
}

/** T-32c: resumed (parked) work asks the host again when the per-task estimate moved more than this. */
export const REESTIMATE_CHANGE = 0.2;

export class RealizeSession {
  events: RealizeEvent[] = [];
  stage: Stage = "idle";
  soul?: GameSoul;
  styleBible?: StyleBible;
  plan?: PartyPlan;
  styleOptions: StyleOption[] = [];
  chosenStyle?: StyleOption;
  adapter?: HarnessAdapter;
  private flow!: FlowSession;
  private open?: Open;
  private approvals = new Set<string>();
  private rejections = new Map<string, string>();
  private flowPlan?: BuildPlan;
  /** T-16: a next-sprint plan is revised by its own author (the Director's notes), not the Producer. */
  private reviser?: (prev: PartyPlan, reason: string) => Promise<PartyPlan>;
  private art: ArtDirector;
  private producer: Producer;
  private now: () => number;
  /** T-32b: lanes whose friend left: who left, and whether the host kept them for later. */
  readonly paused = new Map<string, { memberId: string; name: string; kept: boolean }>();
  /** Members' names as last seen (a friend who left is no longer on the Board). */
  private names = new Map<string, string>();
  /** T-32b: asset costs already on the meter (a reused style frame is not charged twice). */
  private charged = new Set<string>();
  /** T-32b: the cost estimate waiting for the host's yes, if any. */
  costAsk?: string;
  /** T-32c: the per-task cost the last build went ahead on (said yes to, or small enough not to ask). */
  agreedTaskUsd?: number;

  constructor(private o: RealizeOptions) {
    this.art = new ArtDirector(o.artDirector, o.frames);
    this.producer = new Producer(o.producer);
    this.now = o.now ?? Date.now;
    const partyId = o.link.partyId;
    // The meter reads the host's budget from the Board (the party's buddies attach it too).
    if (!budgets.party(partyId).hooks.board) budgets.attach(partyId, { board: () => o.link.board() });
    if (o.harness) {
      // T-32b: each task's cost goes on the party's meter; at 100% of the budget new tasks wait for the host to raise it.
      // T-32c: metered inside admitted, so a task's real cost is on the meter before its estimate is released
      // (else a waiting job could start in the gap where the finished one counts neither as held nor as spent).
      const runner = admitted(meteredRunner(o.harness.runner, partyId), partyId, (c) => {
        const lane = this.board().lanes.find((l) => l.id === c.laneId);
        this.o.link.act("pushStatus", { agent: laneAgent(c.laneId), text: `${lane?.name ?? c.laneId}: paused until building resumes`.slice(0, 280), pct: 0 });
      });
      this.adapter = new HarnessAdapter(o.link, {
        gameDir: o.gameDir, outDir: o.harness.outDir, runner, emit: (e) => (this.onRun(e), this.emit(e)), paused: (laneId) => this.paused.has(laneId), beforeTask: () => this.yieldToFriends(),
        ...(o.harness.record ? { record: o.harness.record } : {}), ...(o.harness.onPaused ? { onPaused: o.harness.onPaused } : {}),
      });
    }
    // T-32b: the buddies record scope choices next to this game; a buddy's lane claim goes through realize.
    scopeLog.register(partyId, { gameDir: o.gameDir, soul: () => this.soul });
    partyActions.set(partyId, { claimLane: (memberId, laneId) => this.claim(memberId, laneId) });
  }

  /** Runs fn with model spend charged to this party (the Producer, unless fn says otherwise). */
  private cost<T>(fn: () => T, agent: "producer" | "art-director" = "producer"): T {
    return withCost({ partyId: this.o.link.partyId, agent }, fn);
  }

  // ---------------------------------------------------------------- questions

  /** Feeds the picked idea to T-06's ideate steps, then opens the first realize vote. */
  async start(): Promise<void> {
    return this.cost(() => this.startNow());
  }

  private async startNow(): Promise<void> {
    if (this.stage !== "idle") throw new Error("realize already started");
    this.flow = new FlowSession(this.o.game, this.o.flowModel);
    // A party flow: co-op and multiplayer answers are expected, not parked (T-15).
    this.flow.state.party = true;
    // The Director's Later list stays parked (T-15 hand-off fix).
    if (this.o.ideate.later?.length) this.flow.state.later = [...new Set([...this.flow.state.later, ...this.o.ideate.later])];
    const given: Partial<Record<StepId, string | undefined>> = {
      pitch: this.o.ideate.pitch,
      genre: this.o.ideate.genre,
      coreLoop: this.o.ideate.coreLoop,
      mechanics: this.o.ideate.mechanics?.join("\n"),
      tone: this.o.ideate.tone,
      scope: this.o.ideate.scope,
    };
    let guard = 0;
    while (this.flow.state.current && IDEATE_STEPS.includes(this.flow.state.current) && guard++ < 40) {
      const step = this.flow.state.current;
      await this.flow.question();
      // A redirect (named IP, scope) stays on the step: take the flow's own take next time.
      const tried = this.flow.state.history.some((h) => h.step === step);
      await this.flow.answer(tried ? "ok" : given[step] ?? "ok");
    }
    this.stage = "questions";
    await this.openQuestion();
  }

  /** A copy of the flow's answers so far (what the group settled). */
  answers(): Record<string, unknown> {
    return structuredClone(this.flow?.state.answers ?? {}) as Record<string, unknown>;
  }

  /** A copy of the flow's Later list (parked ideas). */
  later(): string[] {
    return [...(this.flow?.state.later ?? [])];
  }

  /** The open vote, if any. */
  current(): Open | undefined {
    return this.open;
  }

  private async openQuestion(): Promise<void> {
    const q = await this.flow.question();
    if (!q) return this.finishQuestions();
    const kept = this.kept(q);
    if (kept) {
      await this.flow.answer(kept.value);
      this.emit({ type: "answer", step: q.step, value: kept.value, label: kept.label, how: "lock", counts: {} });
      this.sayAll(`Kept from the original game: ${kept.label}.`);
      return this.openQuestion();
    }
    let options = q.options ?? [];
    let recommended = q.recommended;
    if (q.step === "artStyle") {
      const kit = kitBySlug(String(this.flow.state.answers.kit));
      const dim = kit?.dim ?? "2d";
      const { options: opts, frames } = await this.cost(
        () =>
          this.art.options(
            { pitch: String(this.flow.state.answers.pitch ?? ""), tone: String(this.flow.state.answers.tone ?? ""), kitLabel: kit?.label ?? "", dim, presets: stylesFor(dim) },
            q.recommended,
          ),
        "art-director",
      );
      this.chargeAssets(frames, "style frames");
      this.styleOptions = opts;
      options = opts.map((s) => ({ id: s.id, label: s.label }));
      recommended = "s1";
      this.emit({ type: "style-options", options });
      this.postStyleFrames(opts, frames);
      if (frames?.some(Boolean)) q.text = "Pick a look from the three style frames, or describe it in a few words.";
    }
    const deadline = this.now() + (this.o.timeoutMs ?? 60_000);
    this.open = { question: { ...q, options, recommended }, options, deadline, votes: new Map() };
    this.emit({ type: "question", step: q.step, text: q.text, options, recommended, deadline });
    const rec = options.find((x) => x.id === recommended)?.label ?? recommended;
    const list = options.map((x, i) => `${String.fromCharCode(97 + i)}) ${x.label}`).join("  ");
    this.sayAll(`Quick group vote: ${q.text} ${list}. Already picked for you: ${rec} (${q.why}) Say a letter, your own words, or "ok".`);
  }

  /** T-38: the answer a remix keeps from its original (its engine and kit), if this question has one. */
  private kept(q: Question): { value: string; label: string } | undefined {
    const k = this.o.keep;
    if (k?.engine !== "roblox") return undefined;
    if (q.step === "target") return { value: "roblox", label: q.options?.find((o) => o.id === "roblox")?.label ?? "Roblox" };
    if (q.step === ROBLOX_REALIZE_STEP) {
      const o = q.options?.find((x) => x.id === k.kit) ?? q.options?.find((x) => x.id === q.recommended);
      return o ? { value: o.id, label: o.label } : undefined;
    }
    return undefined;
  }

  /** A member's vote: a letter, an option id, their own words, or "ok" for the default. */
  async vote(memberId: string, text: string): Promise<VoteReply> {
    return this.cost(() => this.voteNow(memberId, text));
  }

  private async voteNow(memberId: string, text: string): Promise<VoteReply> {
    const open = this.open;
    if (!open) return { ok: false, note: "There is no question open right now." };
    if (!this.board().members.some((m) => m.id === memberId)) return { ok: false, note: "Only party members vote." };
    const b = this.ballot(open, text);
    if (!b) return { ok: false, note: `Pick a letter from a to ${String.fromCharCode(96 + open.options.length)}, or say "ok".` };
    open.votes.set(memberId, b);
    await this.check();
    return { ok: true };
  }

  /** The host (or the leader in leader mode) settles the open question now. */
  async lock(actorId: string, text: string): Promise<VoteReply> {
    return this.cost(() => this.lockNow(actorId, text));
  }

  private async lockNow(actorId: string, text: string): Promise<VoteReply> {
    const open = this.open;
    if (!open) return { ok: false, note: "There is no question open right now." };
    if (!this.canSteer(actorId)) return { ok: false, note: "Only the host (or the leader) can lock an answer." };
    const b = this.ballot(open, text);
    if (!b) return { ok: false, note: "I couldn't match that to an option." };
    await this.settle(b, "lock", { [b.key]: 1 });
    return { ok: true };
  }

  /**
   * UI-3: the host (or the leader) ends the open question now, as if its time
   * ran out: whoever has not voted takes the recommended answer.
   */
  async reveal(actorId: string): Promise<VoteReply> {
    return this.cost(async () => {
      if (!this.open) return { ok: false, note: "There is no question open right now." };
      if (!this.canSteer(actorId)) return { ok: false, note: "Only the host (or the leader) can reveal the votes." };
      await this.check(true);
      return { ok: true };
    });
  }

  /** Call regularly (T-15: every second). Past the deadline, everyone who has not voted takes the default. */
  async tick(): Promise<void> {
    if (this.open && this.now() >= this.open.deadline) await this.cost(() => this.check(true));
  }

  private ballot(open: Open, text: string): Ballot | null {
    const raw = oneLine(text ?? "");
    const def = open.options.find((x) => x.id === open.question.recommended);
    if (isDefaultAnswer(raw)) return { key: open.question.recommended, value: open.question.recommended, label: def?.label ?? open.question.recommended };
    const m = matchOption(raw, open.options);
    if (m) return { key: m.id, value: m.id, label: m.label };
    if (/^[a-z0-9][).:]?$/i.test(raw) || !open.question.allowFree || raw.length < 3) return null;
    return { key: `text:${raw.toLowerCase()}`, value: raw.slice(0, 120), label: raw.slice(0, 120) };
  }

  /** Settles when every connected member voted, or (timeout) with defaults for the rest. */
  private async check(timedOut = false): Promise<void> {
    const open = this.open;
    if (!open) return;
    const st = this.board();
    const present = st.members.filter((m) => m.connected).map((m) => m.id);
    for (const id of [...open.votes.keys()]) if (!st.members.some((m) => m.id === id)) open.votes.delete(id);
    const missing = present.filter((id) => !open.votes.has(id));
    if (missing.length && !timedOut) return;
    const ballots = new Map(open.votes);
    const def = this.ballot(open, "ok")!;
    for (const id of missing) ballots.set(id, def);
    const { winner, counts } = settleVotes(ballots, {
      recommended: open.question.recommended,
      hostId: st.party.hostId,
      leaderId: st.party.mode === "leader" ? st.party.leaderId : undefined,
    });
    await this.settle(winner ?? def, timedOut && missing.length ? "timeout" : "votes", counts, missing);
  }

  private async settle(b: Ballot, how: Settled, counts: Record<string, number>, defaulted: string[] = []): Promise<void> {
    const open = this.open!;
    this.open = undefined;
    const step = open.question.step;
    let flowAnswer = b.value;
    if (step === "artStyle") {
      const opt = this.styleOptions.find((s) => s.id === b.key) ?? this.freeStyle(b.value);
      this.chosenStyle = opt;
      const preset = stylesFor(kitBySlug(String(this.flow.state.answers.kit))?.dim ?? "2d").find((p) => p.id === opt.basedOn);
      flowAnswer = preset && preset.label === opt.label ? preset.id : opt.label;
    }
    const r = await this.flow.answer(flowAnswer);
    if (r.redirect || r.retry) await this.flow.answer("ok"); // the flow refused it (named IP): take the default
    this.emit({ type: "answer", step, value: b.value, label: b.label, how, counts, ...(defaulted.length ? { defaulted } : {}) });
    const why = how === "lock" ? "locked by the host" : how === "timeout" ? "time's up, the rest took the default" : "the group voted";
    this.sayAll(`Settled (${why}): ${b.label}.${r.note ? ` ${r.note}` : ""}`);
    await this.openQuestion();
  }

  /** A look described in a friend's own words: the nearest preset's palette and rules, their words as the look. */
  private freeStyle(text: string): StyleOption {
    const dim = kitBySlug(String(this.flow.state.answers.kit))?.dim ?? "2d";
    const o = presetOption(nearestStyle(text, dim), "free");
    if (!findIp(text)) {
      o.label = text;
      o.look = text;
    }
    return o;
  }

  /** One image card per style frame on the Board, so friends see the looks they vote on. */
  private postStyleFrames(opts: StyleOption[], frames: StyleFrame[]): void {
    const posted: { optionId: string; cardId: string; url: string }[] = [];
    for (const f of frames) {
      const i = opts.findIndex((o) => o.id === f.optionId);
      if (i < 0) continue;
      const letter = String.fromCharCode(97 + i);
      const used = new Set(this.board().cards.map((c) => c.id));
      let cardId = `style-${f.optionId}`;
      for (let n = 2; used.has(cardId); n++) cardId = `style-${f.optionId}-${n}`;
      const r = this.o.link.act("addCard", {
        id: cardId,
        authorId: DIRECTOR,
        kind: "idea",
        title: oneLine(`Style ${letter}: ${opts[i].label}`).slice(0, 200),
        oneLine: oneLine(`${opts[i].look}. Vote "${letter}" in chat.`).slice(0, 280),
        refs: [f.url],
        imageUrl: f.url,
      });
      if (r.ok) posted.push({ optionId: f.optionId, cardId, url: f.url });
      else process.stderr.write(`[realize] style frame card refused: ${r.error.code} ${r.error.message}\n`);
    }
    if (posted.length) this.emit({ type: "style-frames", frames: posted });
  }

  // ---------------------------------------------------------------- brief, style bible, plan

  private async finishQuestions(): Promise<void> {
    const out = await this.flow.finish();
    // T-15b: keep the Director's win condition and "not this" line; the plan's win-screen task follows them.
    this.soul = carryDirectorLines(out.gameSoul, this.o.ideate);
    let flowPlan = out.plan;
    if (this.soul !== out.gameSoul) {
      const rebuilt = buildPlan(this.o.game, this.soul, out.styleBible, kitOf(this.flow.state).policy);
      // A plan that fails its schema keeps the flow's own soul and plan.
      if (validate("plan", rebuilt).length) this.soul = out.gameSoul;
      else flowPlan = rebuilt;
    }
    const style = this.chosenStyle ?? this.styleOptions[0];
    this.styleBible = style ? this.art.styleBible(style, out.styleBible, this.soul) : out.styleBible;
    const dir = join(this.o.gameDir, OUTPUT_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "GameSoul.md"), renderGameSoul(this.soul));
    writeFileSync(join(dir, "style-bible.md"), renderStyleBible(this.styleBible));
    this.emit({ type: "style-bible", path: join(dir, "style-bible.md"), optionId: style?.id ?? "flow" });
    const { plan } = await this.producer.plan(this.planInput(flowPlan));
    this.flowPlan = flowPlan;
    await this.post(plan);
  }

  private planInput(flowPlan = this.flowPlan!) {
    return { game: this.o.game, soul: this.soul!, style: this.styleBible!, flowPlan, members: this.interests() };
  }

  private interests(): MemberInterest[] {
    return this.board().members.map((m) => ({ id: m.id, name: m.name, interest: this.o.interests?.[m.id] ?? "" }));
  }

  /** Posts a plan revision: new lanes and tasks on the Board, proposed owners claimed, plan.json written. */
  private async post(plan: PartyPlan): Promise<void> {
    const st = this.board();
    const known = new Set(st.lanes.map((l) => l.id));
    this.must(
      this.o.link.act("proposeTasks", {
        lanes: plan.lanes.filter((l) => !known.has(l.id)).map((l) => ({ id: l.id, name: l.name })),
        tasks: plan.tasks.map((t) => ({ id: boardTaskId(plan.revision, t.id), laneId: t.laneId, title: t.title, acceptance: t.acceptance, agent: "worker" })),
      }),
      "proposeTasks",
    );
    for (const lane of plan.lanes) {
      const now = this.board().lanes.find((l) => l.id === lane.id);
      if (lane.ownerId !== DIRECTOR && now?.ownerId === DIRECTOR && this.board().members.some((m) => m.id === lane.ownerId)) {
        this.o.link.act("claimLane", { memberId: lane.ownerId, laneId: lane.id });
      }
    }
    this.plan = this.withOwners(plan);
    this.writePlan();
    this.approvals.clear();
    this.rejections.clear();
    this.stage = "approval";
    this.emit({ type: "lanes", lanes: this.plan.lanes.map((l) => ({ id: l.id, name: l.name, ownerId: l.ownerId })) });
    this.emit({ type: "plan", revision: plan.revision, path: join(this.o.gameDir, OUTPUT_DIR, "plan.json"), taskIds: plan.tasks.map((t) => boardTaskId(plan.revision, t.id)) });
    for (const m of this.board().members) {
      const mine = this.plan.lanes.filter((l) => l.ownerId === m.id).map((l) => l.name);
      const free = this.plan.lanes.filter((l) => l.ownerId === DIRECTOR).map((l) => l.name);
      this.o.link.say(
        m.id,
        `The plan${plan.revision > 1 ? ` (revision ${plan.revision})` : ""} is on the Board: ${plan.tasks.length} tasks in ${plan.lanes.length} lanes. ` +
          (mine.length ? `I suggested you own: ${mine.join(", ")}. ` : "") +
          (free.length ? `Still with the Director: ${free.join(", ")}; claim any you like. ` : "") +
          `Nothing gets built until the plan is approved.`,
      );
    }
  }

  private withOwners(plan: PartyPlan): PartyPlan {
    const lanes = this.board().lanes;
    return { ...plan, lanes: plan.lanes.map((l) => ({ ...l, ownerId: lanes.find((x) => x.id === l.id)?.ownerId ?? DIRECTOR })) };
  }

  private writePlan(): void {
    writeFileSync(join(this.o.gameDir, OUTPUT_DIR, "plan.json"), JSON.stringify(this.plan, null, 2) + "\n");
  }

  // ---------------------------------------------------------------- lanes

  /** A friend claims a lane (packages/board claimLane). A lane someone else owns is a conflict. */
  claim(memberId: string, laneId: string): ActionResult {
    const r = this.o.link.act("claimLane", { memberId, laneId });
    if (!r.ok && r.error.code === "lane-taken") {
      const ownerId = String(r.error.details?.ownerId ?? "");
      const st = this.board();
      const owner = st.members.find((m) => m.id === ownerId)?.name ?? "someone";
      const lane = st.lanes.find((l) => l.id === laneId)?.name ?? laneId;
      const free = st.lanes.filter((l) => l.ownerId === DIRECTOR).map((l) => l.name);
      this.emit({ type: "lane-conflict", laneId, memberId, ownerId });
      this.o.link.say(memberId, `${owner} already owns ${lane}. Ask them to release it, or pick a free lane${free.length ? `: ${free.join(", ")}` : " (none left right now)"}.`);
    }
    if (r.ok) {
      this.syncOwners();
      // T-32b: claiming a paused lane (a friend left) picks its parked tasks back up.
      if (this.paused.has(laneId)) this.resumeLanes([laneId], "claimed");
    }
    return r;
  }

  release(memberId: string, laneId: string): ActionResult {
    const r = this.o.link.act("releaseLane", { memberId, laneId });
    if (r.ok) this.syncOwners();
    return r;
  }

  /**
   * After the room's `leave` (spec "Edge cases: Friend leaves"): their lanes
   * pause (a task being built finishes, the rest wait, nothing is dropped),
   * and the Director asks the host to reassign them or keep them for later.
   * Votes are recounted.
   */
  async onMemberLeft(memberId: string, lanesToDirector: string[]): Promise<void> {
    return this.cost(() => this.memberLeft(memberId, lanesToDirector));
  }

  private async memberLeft(memberId: string, lanesToDirector: string[]): Promise<void> {
    this.approvals.delete(memberId);
    this.rejections.delete(memberId);
    if (lanesToDirector.length) {
      const st = this.board();
      const who = this.names.get(memberId) ?? "A friend";
      const lanes = lanesToDirector.map((id) => ({ id, name: st.lanes.find((l) => l.id === id)?.name ?? id }));
      this.emit({ type: "lane-orphaned", laneIds: lanesToDirector, memberId });
      for (const l of lanes) this.paused.set(l.id, { memberId, name: who, kept: false });
      this.emit({ type: "lanes-paused", laneIds: lanesToDirector, memberId });
      const names = list(lanes.map((l) => l.name));
      const doing = st.tasks.filter((t) => lanesToDirector.includes(t.laneId) && t.status === "doing").map((t) => t.title);
      const waiting = st.tasks.filter((t) => lanesToDirector.includes(t.laneId) && t.status === "todo").length;
      for (const l of lanes) this.o.link.act("pushStatus", { agent: laneAgent(l.id), text: `${l.name}: paused, ${who} left (waiting for the host)`.slice(0, 280), pct: 0 });
      const host = st.party.hostId;
      const hostName = st.members.find((m) => m.id === host)?.name ?? "the host";
      for (const m of st.members) {
        if (m.id === host) continue;
        this.o.link.say(m.id, `${who} left, so ${names} went back to the Director and ${lanes.length > 1 ? "are" : "is"} paused${doing.length ? ` (${list(doing)} still finishes)` : ""}. The Director is asking ${hostName} what to do; you can also claim ${lanes.length > 1 ? "them" : "it"}.`);
      }
      this.o.link.say(
        host,
        `The Director asks: ${who} left, so ${names} went back to the Director and ${lanes.length > 1 ? "are" : "is"} paused` +
          `${doing.length ? `; ${list(doing)} still finishes` : ""}${waiting ? `; ${waiting} task${waiting === 1 ? " waits" : "s wait"}` : ""}. ` +
          `Say "reassign" (the Director builds ${lanes.length > 1 ? "them" : "it"} and anyone can claim ${lanes.length > 1 ? "them" : "it"}), "give ${lanes[0].name} to <name>", or "keep" to park ${lanes.length > 1 ? "them" : "it"} for later.`,
      );
      chatAsks.open(this.o.link.partyId, { id: `lanes-${memberId}`, memberId: host, hear: (text) => this.laneDecision(memberId, text) });
    }
    this.syncOwners();
    if (this.open) await this.check();
    if (this.stage === "approval") await this.decide();
  }

  /** The host's answer about a friend's paused lanes. False: not about the lanes (the buddy takes the line). */
  laneDecision(leftId: string, text: string): boolean {
    const mine = [...this.paused].filter(([, p]) => p.memberId === leftId).map(([id]) => id);
    const partyId = this.o.link.partyId;
    if (!mine.length) {
      chatAsks.close(partyId, `lanes-${leftId}`);
      return false;
    }
    const st = this.board();
    const host = st.party.hostId;
    const t = text.toLowerCase();
    const laneNamed = (s: string) =>
      mine.find((id) => {
        const name = (st.lanes.find((l) => l.id === id)?.name ?? id).toLowerCase();
        const bare = s.replace(/\b(lane|the)\b/g, "").trim();
        return s.includes(name) || (!!bare && name.includes(bare)) || s.includes(id.toLowerCase());
      });
    const give = /\b(?:give|hand|assign|reassign)\s+(?:(?:the\s+)?(.+?)\s+)?to\s+(\w+)/.exec(t);
    if (give) {
      const to = st.members.find((m) => m.name.toLowerCase() === give[2] || m.name.toLowerCase().startsWith(give[2]));
      const named = (give[1] ?? "").replace(/\b(lane|lanes|the|it|them)\b/g, "").trim();
      const which = named ? laneNamed(named) : mine[0];
      if (!to || !which) {
        this.o.link.say(host, `I couldn't match that. Say "give ${st.lanes.find((l) => l.id === mine[0])?.name ?? mine[0]} to <a friend's name>", "reassign" or "keep".`);
        return true;
      }
      const r = this.o.link.act("claimLane", { memberId: to.id, laneId: which });
      if (!r.ok) {
        this.o.link.say(host, `${to.name} can't take it (${r.error.message}).`);
        return true;
      }
      this.syncOwners();
      const lane = st.lanes.find((l) => l.id === which)?.name ?? which;
      this.o.link.say(to.id, `${st.members.find((m) => m.id === host)?.name ?? "The host"} gave you ${lane}. Its next tasks are yours to steer.`);
      this.o.link.say(host, `${lane} is ${to.name}'s now; its tasks pick up again.`);
      this.resumeLanes([which], "given");
      return true;
    }
    // A short reply (or one naming the lane) is about the lanes; a longer chat line goes to the buddy.
    const short = t.split(/\s+/).filter(Boolean).length <= 6 || !!laneNamed(t);
    if (short && /\b(keep|later|park|hold|save)\b/.test(t)) {
      for (const id of mine) this.paused.get(id)!.kept = true;
      const names = list(mine.map((id) => st.lanes.find((l) => l.id === id)?.name ?? id));
      for (const id of mine) this.o.link.act("pushStatus", { agent: laneAgent(id), text: `${st.lanes.find((l) => l.id === id)?.name ?? id}: kept for later (parked)`.slice(0, 280), pct: 0 });
      this.emit({ type: "lanes-kept", laneIds: mine });
      this.o.link.say(host, `Kept for later: ${names}. Its tasks stay parked on the Board, nothing is lost. Say "resume" (or claim it) when you want it built.`);
      return true;
    }
    // No bare "yes" here: a cost estimate may be waiting for the host's yes at the same time.
    if (short && /\b(reassign|resume|director|anyone|unpause)\b/.test(t)) {
      const names = list(mine.map((id) => st.lanes.find((l) => l.id === id)?.name ?? id));
      this.o.link.say(host, `${names} ${mine.length > 1 ? "go" : "goes"} to the Director; anyone can still claim ${mine.length > 1 ? "them" : "it"}. The parked tasks pick up again.`);
      this.resumeLanes(mine, "reassign");
      return true;
    }
    return false;
  }

  /** Lanes no longer paused: their parked tasks go back into the queue (and run now if the studio is idle). */
  resumeLanes(laneIds: string[], how: "reassign" | "claimed" | "given"): void {
    const back = laneIds.filter((id) => this.paused.delete(id));
    if (!back.length) return;
    this.emit({ type: "lanes-resumed", laneIds: back, how });
    const n = this.adapter?.resume() ?? 0;
    if (n && this.stage === "built" && this.adapter && !this.adapter.running) void this.runParked().catch(() => undefined);
  }

  /**
   * Parked tasks picked up after the build finished: run them now (each
   * change still goes through the gates). T-32c: a fresh estimate first,
   * against what is left of the budget now; the host is asked again when it
   * moved more than 20% from the cost the build went ahead on, or when it is
   * big anyway (confirmCost's usual rule).
   */
  private async runParked(): Promise<void> {
    if (!this.adapter) return;
    this.stage = "building";
    try {
      const tasks = this.adapter.pending.length;
      const per = budgets.party(this.o.link.partyId).taskUsd();
      const agreed = this.agreedTaskUsd ?? per;
      const moved = per > 0 && (agreed > 0 ? Math.abs(per - agreed) / agreed > REESTIMATE_CHANGE : true);
      await this.cost(() => this.confirmCost(tasks, moved ? { was: agreed * tasks } : {}));
      await this.cost(() => this.adapter!.runAll());
    } finally {
      this.stage = "built";
    }
  }

  private syncOwners(): void {
    if (!this.plan) return;
    this.plan = this.withOwners(this.plan);
    if (this.stage === "approval") this.writePlan();
  }

  // ---------------------------------------------------------------- approval

  /**
   * One member approves. everyone mode: a majority of members; leader mode:
   * the leader (or host); inspire mode: the host. The Board's approvePlan is
   * then run as the host (or leader), the only roles it accepts.
   */
  async approve(memberId: string): Promise<VoteReply> {
    return this.cost(() => this.approveNow(memberId));
  }

  private async approveNow(memberId: string): Promise<VoteReply> {
    if (this.stage !== "approval") return { ok: false, note: "There is no plan waiting for approval." };
    if (!this.board().members.some((m) => m.id === memberId)) return { ok: false, note: "Only party members approve." };
    this.rejections.delete(memberId);
    this.approvals.add(memberId);
    this.emit({ type: "approval", memberId, approve: true });
    await this.decide();
    return { ok: true };
  }

  /** One member rejects with a reason. When the rejection carries (see approve), the Producer revises. */
  async reject(memberId: string, reason: string): Promise<VoteReply> {
    return this.cost(() => this.rejectNow(memberId, reason));
  }

  private async rejectNow(memberId: string, reason: string): Promise<VoteReply> {
    if (this.stage !== "approval") return { ok: false, note: "There is no plan waiting for approval." };
    if (!this.board().members.some((m) => m.id === memberId)) return { ok: false, note: "Only party members can reject." };
    const why = oneLine(reason ?? "") || "no reason given";
    this.approvals.delete(memberId);
    this.rejections.set(memberId, why);
    // UI-4: a worry takes the member's "I'm in" back.
    if (this.board().party.ready?.includes(memberId)) this.o.link.act("setReady", { memberId, ready: false });
    this.emit({ type: "approval", memberId, approve: false, reason: why });
    const st = this.board();
    const carries = this.decides(st.party.mode, memberId, st) || (st.party.mode === "everyone" && this.rejections.size > st.members.length / 2);
    if (!carries) {
      const name = st.members.find((m) => m.id === memberId)?.name ?? "A friend";
      this.o.link.say(st.party.hostId, `${name} has a worry about the plan: ${why}`);
      return { ok: true, note: "Your worry went to the host." };
    }
    await this.revise([...this.rejections.values()].join("; "));
    return { ok: true };
  }

  private decides(mode: PartyMode, memberId: string, st: BoardState): boolean {
    if (memberId === st.party.hostId) return true;
    return mode === "leader" && memberId === st.party.leaderId;
  }

  private async decide(): Promise<void> {
    if (this.stage !== "approval") return;
    const st = this.board();
    const mode = st.party.mode;
    const steer = [...this.approvals].find((id) => this.decides(mode, id, st));
    const majority = mode === "everyone" && this.approvals.size > st.members.length / 2;
    if (!(mode === "everyone" ? majority : steer)) return;
    const actor = steer ?? st.party.hostId;
    this.must(this.o.link.act("approvePlan", { actorId: actor }), "approvePlan");
    this.approvedBy(mode === "everyone" ? "majority" : actor, false);
  }

  /**
   * UI-4 ready-check: the host (or the leader in leader mode) locks the plan
   * in. The Board's lockPlan holds the rule (everyone mode: every connected
   * member tapped "I'm in"; leader and inspire modes: any time) and runs
   * approvePlan; then the same path as approve(): plan.json and the harness. (lock() settles a realize question.)
   */
  async lockPlan(memberId: string): Promise<VoteReply> {
    return this.cost(() => this.lockPlanNow(memberId));
  }

  private async lockPlanNow(memberId: string): Promise<VoteReply> {
    if (this.stage !== "approval") return { ok: false, note: "There is no plan waiting to lock in." };
    const r = this.o.link.act("lockPlan", { actorId: memberId });
    if (!r.ok) {
      const st = this.board();
      if (r.error.code === "not-ready") {
        const waiting = ((r.error.details?.waiting as string[] | undefined) ?? []).map((id) => st.members.find((m) => m.id === id)?.name ?? id);
        return { ok: false, code: "not-ready", note: `Waiting for ${waiting.join(" and ")} to tap I'm in.` };
      }
      if (r.error.code === "not-allowed") return { ok: false, code: "not-allowed", note: st.party.mode === "leader" ? "Only the leader (or the host) locks the plan in." : "Only the host locks the plan in." };
      return { ok: false, code: r.error.code, note: r.error.message };
    }
    this.rejections.delete(memberId);
    this.approvals.add(memberId);
    this.emit({ type: "approval", memberId, approve: true });
    this.approvedBy(memberId, true);
    return { ok: true };
  }

  /** The Board approved the plan: write it with owners, tell everyone, queue the harness. */
  private approvedBy(by: string, locked: boolean): void {
    const mode = this.board().party.mode;
    this.plan = this.withOwners(this.plan!);
    this.writePlan();
    this.stage = "approved";
    this.emit({ type: "plan-approved", revision: this.plan.revision, by });
    this.sayAll(locked ? "The plan is locked in. The studio starts building, lane by lane." : `The plan is approved${mode === "everyone" ? " by most of the group" : ""}. The studio starts building, lane by lane.`);
    if (this.adapter) this.adapter.queue(this.plan);
  }

  private async revise(reason: string): Promise<void> {
    const prev = this.plan!;
    this.stage = "revising"; // approve/reject wait for the next revision
    this.emit({ type: "plan-rejected", revision: prev.revision, reason });
    // Retire the rejected revision's open tasks (the Board has no delete): they show as failed, replaced below.
    for (const t of prev.tasks) {
      const id = boardTaskId(prev.revision, t.id);
      if (this.board().tasks.find((x) => x.id === id)?.status === "todo") this.o.link.act("setTaskStatus", { taskId: id, status: "failed" });
    }
    this.o.link.act("pushStatus", { agent: "producer", text: `Plan revision ${prev.revision} was sent back; writing revision ${prev.revision + 1}`, pct: 0 });
    const plan = this.reviser ? await this.reviser(prev, reason) : (await this.producer.revise(this.planInput(), prev, reason)).plan;
    await this.post(plan);
  }

  // ---------------------------------------------------------------- next sprint (T-16)

  /**
   * After a build, the next sprint's plan (the Director's tasks from playtest
   * notes) goes through the same approval as the first plan: tasks on the
   * Board, approve by the party's rule or send back, then the harness queue.
   * `revise` rewrites it when a rejection carries (default: keep the tasks).
   */
  async nextSprint(plan: PartyPlan, revise?: (prev: PartyPlan, reason: string) => Promise<PartyPlan>): Promise<void> {
    if (this.stage !== "built" && !(this.stage === "approved" && !this.adapter)) throw new Error(`no next sprint while ${this.stage}`);
    if (!this.plan || plan.revision <= this.plan.revision) throw new Error("a next sprint needs a newer plan revision");
    this.reviser = revise ?? (async (prev) => ({ ...prev, revision: prev.revision + 1 }));
    await this.post(plan);
  }

  /**
   * T-16: drops a next sprint that waits for approval (the host rolled the game
   * back, so notes on the newer version no longer apply). Its open tasks
   * retire as failed (the Board has no delete) and the session is built again.
   */
  cancelSprint(): boolean {
    if (this.stage !== "approval" || !this.reviser || !this.plan) return false;
    for (const t of this.plan.tasks) {
      const id = boardTaskId(this.plan.revision, t.id);
      if (this.board().tasks.find((x) => x.id === id)?.status === "todo") this.o.link.act("setTaskStatus", { taskId: id, status: "failed" });
    }
    this.approvals.clear();
    this.rejections.clear();
    this.stage = "built";
    return true;
  }

  // ---------------------------------------------------------------- build

  /** T-94: the first playable version (see build()). */
  private playable?: { after: number; done: number; failed: boolean; fired: boolean; cb: () => void; yieldWhile?: () => boolean };

  /**
   * T-94: once the first version is out, the rest of the plan waits while a friend's own ask
   * (a call-out or request) is being built, at most YIELD_MAX_MS each time: friends' changes
   * come first, and a plan task running beside one doubled its time on a busy machine.
   */
  private async yieldToFriends(): Promise<void> {
    const p = this.playable;
    if (!p?.fired || !p.yieldWhile) return;
    const end = Date.now() + RealizeSession.YIELD_MAX_MS;
    while (p.yieldWhile() && Date.now() < end) await new Promise((r) => setTimeout(r, RealizeSession.YIELD_POLL_MS));
  }

  static YIELD_MAX_MS = 10 * 60_000;
  static YIELD_POLL_MS = 2000;

  private onRun(e: RealizeEvent): void {
    const p = this.playable;
    if (!p || p.fired || e.type !== "run") return;
    if (e.status === "failed" || e.status === "skipped") p.failed = true;
    if (e.status === "done") p.done++;
    if (!p.failed && p.done >= p.after) {
      p.fired = true;
      p.cb();
    }
  }

  /**
   * Runs the queued harness tasks in order (T-15 calls it after approval).
   * T-94: with `firstPlayable`, `onPlayable` fires once the first `after`
   * tasks are done with none failed (the core loop is in: friends can play),
   * while the rest of the plan keeps building and lands live as it merges.
   */
  async build(firstPlayable?: { after: number; onPlayable: () => void; yieldWhile?: () => boolean }): Promise<void> {
    if (!this.adapter || this.stage !== "approved") throw new Error("nothing to build: approve the plan with a harness attached");
    this.stage = "building";
    this.playable = firstPlayable && firstPlayable.after > 0 ? { after: firstPlayable.after, done: 0, failed: false, fired: false, cb: firstPlayable.onPlayable, ...(firstPlayable.yieldWhile ? { yieldWhile: firstPlayable.yieldWhile } : {}) } : undefined;
    try {
      // T-32b: a big job asks the host first (T-48: in plain words, no money).
      await this.cost(() => this.confirmCost(this.adapter!.pending.length));
      await this.cost(() => this.adapter!.runAll());
    } finally {
      this.stage = "built";
    }
  }

  /**
   * Spec "Edge cases: Cost runaway": before a big job (many tasks, or an
   * estimate over the threshold) the buddies say what it will cost and the
   * build waits for the host's yes, in chat or on the meter. Free (dry) runs
   * and small jobs go straight on.
   */
  private async confirmCost(tasks: number, again: { was?: number } = {}): Promise<void> {
    const partyId = this.o.link.partyId;
    const meter = budgets.party(partyId);
    const per = meter.taskUsd();
    const est = per * tasks;
    const reask = again.was !== undefined && est > 0;
    if (!reask && !budgets.isBig(est, tasks)) {
      this.agreedTaskUsd = per;
      return;
    }
    const st = this.board();
    const host = st.party.hostId;
    const hostName = st.members.find((m) => m.id === host)?.name ?? "the host";
    const { id, answer } = meter.ask({ what: `Build ${tasks} task${tasks === 1 ? "" : "s"}`, usd: est, jobs: tasks, memberId: host });
    this.costAsk = id;
    this.emit({ type: "cost-estimate", usd: est, tasks, askId: id });
    // T-48: plain words, never money. The estimate stays on the meter (admin pages show it in dollars).
    const left = meter.view().remainingUsd;
    const over = est > left ? ` Some of it will wait until building resumes on ${resetDate()}.` : "";
    const time = aboutTime(buildMinutes(tasks, Math.max(1, st.lanes.length)));
    this.o.link.act("pushStatus", { agent: "producer", text: `Waiting for ${hostName}'s OK on a big build (${plural(tasks, "task")})`.slice(0, 280), pct: 0 });
    const changed = reask ? " It grew since you said yes." : "";
    this.o.link.say(host, `Before the studio starts: this is a big one, ${plural(tasks, "task")}, so it'll take a while (${time}).${changed} Go ahead? Say "yes", "not now" to hold it, or "cancel".${over}`);
    for (const m of st.members) if (m.id !== host) this.o.link.say(m.id, `This build is a big one (${plural(tasks, "task")}). Waiting for ${hostName}'s OK.`);
    chatAsks.open(partyId, {
      id,
      memberId: host,
      hear: (text) => {
        if (/^\s*(cancel|drop it|forget it|never ?mind)\b/i.test(text)) {
          meter.cancel(id);
          this.o.link.say(host, "OK, dropped that build. Approve a plan again when you want the studio to start.");
          return true;
        }
        const c = /^\s*(not now|later|hold|wait)\b/i.test(text) ? "no" : readConsent(text);
        if (c === "unclear") return false;
        const r = meter.answer(id, host, c === "yes");
        if (r.ok && c === "no") this.o.link.say(host, `OK, holding the build. Say "yes" when you want it (or answer it in the Party tab), or "cancel" to drop it.`);
        return r.ok;
      },
    });
    const yes = await answer;
    chatAsks.close(partyId, id);
    this.costAsk = undefined;
    if (!yes) throw new Error("the build was cancelled before it started");
    this.agreedTaskUsd = per;
    this.emit({ type: "cost-approved", askId: id });
    this.o.link.act("pushStatus", { agent: "producer", text: `${hostName} said yes: building ${tasks} tasks`.slice(0, 280), pct: 0 });
  }

  /** Image costs from the asset router's manifest (\`.buildparty/assets.json\`), once per file. */
  private chargeAssets(frames: (StyleFrame | undefined)[] | undefined, what: string): void {
    const files = (frames ?? []).map((f) => (f as { file?: string } | undefined)?.file).filter((f): f is string => !!f);
    if (!files.length) return;
    const path = join(this.o.gameDir, OUTPUT_DIR, "assets.json");
    if (!existsSync(path)) return;
    try {
      const m = JSON.parse(readFileSync(path, "utf8")) as { assets?: { id?: string; file?: string; cost?: number }[] } | { id?: string; file?: string; cost?: number }[];
      const recs = Array.isArray(m) ? m : (m.assets ?? []);
      let sum = 0;
      for (const r of recs) {
        const key = `${r.id ?? r.file}:${r.cost ?? 0}`;
        if (!r.file || !files.includes(r.file) || this.charged.has(key)) continue;
        this.charged.add(key);
        sum += Number(r.cost ?? 0);
      }
      if (sum > 0) budgets.party(this.o.link.partyId).record({ usd: sum, agent: "assets", what });
    } catch {
      // A manifest we cannot read costs nothing here; the router still kept its own budget.
    }
  }

  // ---------------------------------------------------------------- helpers

  private board(): BoardState {
    const st = this.o.link.board();
    for (const m of st.members) this.names.set(m.id, m.name);
    return st;
  }

  private canSteer(id: string): boolean {
    const p = this.board().party;
    return id === p.hostId || (p.mode === "leader" && id === p.leaderId);
  }

  private sayAll(text: string): void {
    for (const m of this.board().members) this.o.link.say(m.id, text);
  }

  private emit(e: RealizeEvent): void {
    this.events.push(e);
    this.o.onEvent?.(e);
  }

  private must(r: ActionResult, what: string): void {
    if (!r.ok) throw new Error(`${what} refused: ${r.error.code} ${r.error.message}`);
  }
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Most votes wins. Ties: the recommended answer if it is tied, else the
 * leader's vote (leader mode), else the host's, else whichever was voted
 * first.
 */
export function settleVotes(
  ballots: Map<string, Ballot>,
  o: { recommended: string; hostId: string; leaderId?: string },
): { winner?: Ballot; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const first = new Map<string, Ballot>();
  for (const b of ballots.values()) {
    counts[b.key] = (counts[b.key] ?? 0) + 1;
    if (!first.has(b.key)) first.set(b.key, b);
  }
  const best = Math.max(0, ...Object.values(counts));
  const tied = [...first.keys()].filter((k) => counts[k] === best);
  if (!tied.length) return { counts };
  const pick =
    (tied.length > 1 &&
      (tied.find((k) => k === o.recommended) ??
        [o.leaderId, o.hostId].map((id) => (id ? ballots.get(id)?.key : undefined)).find((k) => k && tied.includes(k)))) ||
    tied[0];
  return { winner: first.get(pick), counts };
}
