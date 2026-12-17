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
import { boardTaskId, HarnessAdapter, type HarnessRunner } from "./adapter.ts";
import { ArtDirector, presetOption, type ArtDirectorModel, type StyleFrame, type StyleFrameProvider, type StyleOption } from "./art-director.ts";
import { Producer, type MemberInterest, type PartyPlan, type ProducerModel } from "./producer.ts";
import type { ActionResult, IdeateResult, RealizeEvent, RealizeLink, Settled } from "./types.ts";

export const REALIZE_STEPS: StepId[] = ["kit", "controls", "artStyle", "audioMood", "players", "target"];
const IDEATE_STEPS = STEP_ORDER.filter((s) => !REALIZE_STEPS.includes(s));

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
  harness?: { runner: HarnessRunner; outDir: string };
  onEvent?: (e: RealizeEvent) => void;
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
}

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

  constructor(private o: RealizeOptions) {
    this.art = new ArtDirector(o.artDirector, o.frames);
    this.producer = new Producer(o.producer);
    this.now = o.now ?? Date.now;
    if (o.harness) {
      this.adapter = new HarnessAdapter(o.link, { gameDir: o.gameDir, outDir: o.harness.outDir, runner: o.harness.runner, emit: (e) => this.emit(e) });
    }
  }

  // ---------------------------------------------------------------- questions

  /** Feeds the picked idea to T-06's ideate steps, then opens the first realize vote. */
  async start(): Promise<void> {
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
    let options = q.options ?? [];
    let recommended = q.recommended;
    if (q.step === "artStyle") {
      const kit = kitBySlug(String(this.flow.state.answers.kit));
      const dim = kit?.dim ?? "2d";
      const { options: opts, frames } = await this.art.options(
        { pitch: String(this.flow.state.answers.pitch ?? ""), tone: String(this.flow.state.answers.tone ?? ""), kitLabel: kit?.label ?? "", dim, presets: stylesFor(dim) },
        q.recommended,
      );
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

  /** A member's vote: a letter, an option id, their own words, or "ok" for the default. */
  async vote(memberId: string, text: string): Promise<VoteReply> {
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
    const open = this.open;
    if (!open) return { ok: false, note: "There is no question open right now." };
    if (!this.canSteer(actorId)) return { ok: false, note: "Only the host (or the leader) can lock an answer." };
    const b = this.ballot(open, text);
    if (!b) return { ok: false, note: "I couldn't match that to an option." };
    await this.settle(b, "lock", { [b.key]: 1 });
    return { ok: true };
  }

  /** Call regularly (T-15: every second). Past the deadline, everyone who has not voted takes the default. */
  async tick(): Promise<void> {
    if (this.open && this.now() >= this.open.deadline) await this.check(true);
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
    await this.settle(winner ?? def, timedOut && missing.length ? "timeout" : "votes", counts);
  }

  private async settle(b: Ballot, how: Settled, counts: Record<string, number>): Promise<void> {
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
    this.emit({ type: "answer", step, value: b.value, label: b.label, how, counts });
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
    if (r.ok) this.syncOwners();
    return r;
  }

  release(memberId: string, laneId: string): ActionResult {
    const r = this.o.link.act("releaseLane", { memberId, laneId });
    if (r.ok) this.syncOwners();
    return r;
  }

  /** After the room's `leave`: say which lanes went back to the Director, and recount votes. */
  async onMemberLeft(memberId: string, lanesToDirector: string[]): Promise<void> {
    this.approvals.delete(memberId);
    this.rejections.delete(memberId);
    if (lanesToDirector.length) {
      const st = this.board();
      const names = lanesToDirector.map((id) => st.lanes.find((l) => l.id === id)?.name ?? id);
      this.emit({ type: "lane-orphaned", laneIds: lanesToDirector, memberId });
      this.sayAll(`A friend left, so ${names.join(", ")} went back to the Director. Anyone can claim ${names.length > 1 ? "them" : "it"}; if nobody does, the Director builds ${names.length > 1 ? "them" : "it"}.`);
    }
    this.syncOwners();
    if (this.open) await this.check();
    if (this.stage === "approval") await this.decide();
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
    if (this.stage !== "approval") return { ok: false, note: "There is no plan waiting for approval." };
    if (!this.board().members.some((m) => m.id === memberId)) return { ok: false, note: "Only party members can reject." };
    const why = oneLine(reason ?? "") || "no reason given";
    this.approvals.delete(memberId);
    this.rejections.set(memberId, why);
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
    this.plan = this.withOwners(this.plan!);
    this.writePlan();
    this.stage = "approved";
    this.emit({ type: "plan-approved", revision: this.plan.revision, by: mode === "everyone" ? "majority" : actor });
    this.sayAll(`The plan is approved${mode === "everyone" ? " by most of the group" : ""}. The studio starts building, lane by lane.`);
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

  /** Runs the queued harness tasks in order (T-15 calls it after approval). */
  async build(): Promise<void> {
    if (!this.adapter || this.stage !== "approved") throw new Error("nothing to build: approve the plan with a harness attached");
    this.stage = "building";
    await this.adapter.runAll();
    this.stage = "built";
  }

  // ---------------------------------------------------------------- helpers

  private board(): BoardState {
    return this.o.link.board();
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
