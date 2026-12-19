// The "Play together" step (T-16): the host hits Playtest, the game is frozen
// as a version (git tag plus build id) with its own play link, everyone
// plays, then each friend's buddy asks "Fun 1 to 5?" and "One thing to
// change?" (free text, or the buttons in the client), asks before sharing the
// note, and the Director turns the notes into the next sprint. Versions can be
// rolled back by the host.
import type { BoardState } from "@buildparty/protocol";
import { decideConsent, type ConsentClassifier } from "../../buddy/src/consent.ts";
import { proposeSprint, type Proposal, type SprintLane, type SprintModel } from "./sprint.ts";
import { avgFun, type FeedbackStore, type History, type Note, type Version } from "./store.ts";
import type { PreviewDeployer } from "./preview.ts";
import { freeze, rollback as gitRollback, tagFor } from "./versions.ts";

/** Default play time before the questions (the brief: host-set, default 5 minutes). */
export const DEFAULT_PLAY_MINUTES = 5;
/** How long buddies wait for answers before the Director plans with what it has [guess]. */
export const DEFAULT_FEEDBACK_MS = 3 * 60_000;

export const FUN_QUESTION = "Fun 1 to 5? (1 = meh, 5 = loved it)";
export const CHANGE_QUESTION = "One thing to change?";

export type PlaytestStage = "playing" | "feedback" | "proposing" | "proposed" | "failed";

type Step = "fun" | "note" | "share" | "done";
interface Answer {
  step: Step;
  fun?: number;
  note?: string;
  /** UI-5: the fun card's tags. */
  tags?: string[];
  simpler: boolean;
}

export interface PlaytestDeps {
  /** The live Board (members, host, mode). */
  board(): BoardState;
  /** The member's buddy says this (it is their buddy asking). */
  say(memberId: string, text: string): void | Promise<void>;
  gameDir: string;
  slug: string;
  store: FeedbackStore;
  preview: PreviewDeployer;
  /** Lanes the next sprint's tasks go to. */
  lanes(): SprintLane[];
  /** The game's pitch, one line, for the Director. */
  pitch(): string;
  /** The Haiku consent reader for "OK to share?" (absent: the regex only). */
  consent?: ConsentClassifier;
  sprintModel?: SprintModel;
  /** Called with the Director's proposal; the caller puts it through the plan approval flow. */
  onProposal(p: Proposal, version: number): Promise<void>;
  onChange?(): void;
  now?: () => number;
  feedbackMs?: number;
  log?: (line: string) => void;
}

export interface Reply {
  ok: boolean;
  note?: string;
}

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/** A 1 to 5 score from "4", "4/5", "four", "a solid 4!"; null when there is none or it is ambiguous. */
export function funOf(text: string): number | null {
  const t = text.toLowerCase();
  const found = new Set<number>();
  for (const m of t.matchAll(/(?<![\d.])(\d+)(?:\s*\/\s*5)?(?![\d.])/g)) found.add(Number(m[1]));
  for (const [w, n] of Object.entries(NUM_WORDS)) if (new RegExp(`\\b${w}\\b`).test(t)) found.add(n);
  if (found.size !== 1) return null;
  const n = [...found][0];
  return n >= 1 && n <= 5 ? n : null;
}

/** "skip", "nothing", "no" and friends: no change to suggest. */
export function isSkip(text: string): boolean {
  return /^(?:skip|pass|no|nope|nah|nothing|none|nothing really|nothing to change|n\/a|na|idk|dunno|no idea|not sure|all good|it'?s fine|fine|no changes?|nothing comes to mind)[.! ]*$/i.test(text.trim().replace(/’/g, "'"));
}

export class Playtest {
  stage?: PlaytestStage;
  version?: number;
  playUrl?: string;
  endsAt = 0;
  detail?: string;
  proposal?: Proposal;
  private answers = new Map<string, Answer>();
  /** One chat line at a time per member: a later "no" never races an earlier unclear reply. */
  private chains = new Map<string, Promise<void>>();
  private now: () => number;
  private busy = false;

  constructor(private d: PlaytestDeps) {
    this.now = d.now ?? Date.now;
  }

  private log(l: string): void {
    this.d.log?.(`[playtest] ${l}`);
  }
  private changed(): void {
    this.d.onChange?.();
  }
  private canSteer(id: string): boolean {
    const p = this.d.board().party;
    return id === p.hostId || (p.mode === "leader" && id === p.leaderId);
  }
  private sayAll(text: string): void {
    for (const m of this.d.board().members) void this.d.say(m.id, text);
  }

  /** True while a playtest is running (playing, asking or planning): no new playtest, no rollback. */
  get running(): boolean {
    return this.stage === "playing" || this.stage === "feedback" || this.stage === "proposing";
  }

  history(): History {
    return this.d.store.load();
  }

  // ------------------------------------------------------------ start, end, tick

  /** Host (or leader): freeze the game as the next version, publish its link, start the clock. */
  async start(actorId: string, minutes = DEFAULT_PLAY_MINUTES): Promise<Reply> {
    if (!this.canSteer(actorId)) return { ok: false, note: "Only the host (or the leader) can start a playtest." };
    if (this.running || this.busy) return { ok: false, note: "A playtest is already running." };
    this.busy = true;
    try {
      const h = this.d.store.load();
      const n = Math.max(0, ...h.versions.map((v) => v.n)) + 1;
      // UI-5: save points say what changed (Board tasks done since the last version) and who froze it.
      const tasks = this.d.board().tasks ?? [];
      const done = tasks.filter((t) => t.status === "done").map((t) => t.id);
      const before = new Set(h.versions.at(-1)?.done ?? []);
      const fresh = tasks.filter((t) => t.status === "done" && !before.has(t.id)).map((t) => t.title);
      const what = fresh.length ? `${fresh.slice(0, 3).join(", ")}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ""}`.slice(0, 200) : undefined;
      const frozen = freeze(this.d.gameDir, n, `Version ${n}: playtest`);
      const buildId = `${this.d.slug}-v${n}-${frozen.commit.slice(0, 10)}`;
      const { playUrl } = await this.d.preview.deploy({ gameDir: this.d.gameDir, slug: this.d.slug, version: n, buildId });
      h.versions.push({ n, tag: frozen.tag, commit: frozen.commit, buildId, playUrl, at: this.now(), notes: [], by: actorId, done, ...(what ? { what } : {}) });
      h.current = n;
      this.d.store.save(h);
      this.version = n;
      this.playUrl = playUrl;
      this.stage = "playing";
      this.detail = undefined;
      this.proposal = undefined;
      this.answers.clear();
      const mins = Math.min(60, Math.max(1, Math.round(minutes)));
      this.endsAt = this.now() + mins * 60_000;
      this.sayAll(`Playtest time! Version ${n} is frozen so everyone plays the same game: ${playUrl} Play for about ${mins} minute${mins === 1 ? "" : "s"}, then I'll ask you two quick questions.`);
      this.log(`version ${n} frozen as ${frozen.tag} (${buildId}) at ${playUrl}`);
      this.changed();
      return { ok: true };
    } catch (e) {
      this.log(`start failed: ${(e as Error).message}`);
      return { ok: false, note: `The playtest could not start: ${(e as Error).message}` };
    } finally {
      this.busy = false;
    }
  }

  /** Host (or leader): play time is over now. */
  async end(actorId: string): Promise<Reply> {
    if (!this.canSteer(actorId)) return { ok: false, note: "Only the host (or the leader) can end the playtest." };
    if (this.stage !== "playing") return { ok: false, note: "No playtest is being played right now." };
    await this.beginFeedback();
    return { ok: true };
  }

  /** Call every second: play time and the feedback wait run out here. */
  async tick(): Promise<void> {
    if (this.stage === "playing" && this.now() >= this.endsAt) await this.beginFeedback();
    else if (this.stage === "feedback" && this.now() >= this.endsAt) await this.finish();
  }

  private async beginFeedback(): Promise<void> {
    this.stage = "feedback";
    this.endsAt = this.now() + (this.d.feedbackMs ?? DEFAULT_FEEDBACK_MS);
    for (const m of this.d.board().members) {
      if (!m.connected) continue;
      const a = this.answers.get(m.id);
      if (a?.step === "done") continue;
      this.answers.set(m.id, { step: "fun", simpler: false, ...(a?.fun ? { fun: a.fun } : {}), ...(a?.tags ? { tags: a.tags } : {}) });
      void this.d.say(m.id, `Time's up! Quick feedback for version ${this.version}. ${FUN_QUESTION}`);
    }
    this.changed();
    await this.checkDone();
  }

  // ------------------------------------------------------------ answers

  /** True when this member's next chat line is an answer to a playtest question. */
  wants(memberId: string): boolean {
    const a = this.answers.get(memberId);
    return this.stage === "feedback" && !!a && a.step !== "done";
  }

  /** A chat line from a member while their buddy is asking (in order, one at a time per member). */
  hear(memberId: string, text: string): Promise<void> {
    const prev = this.chains.get(memberId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(() => this.hearNow(memberId, text));
    this.chains.set(memberId, next);
    return next;
  }

  private async hearNow(memberId: string, text: string): Promise<void> {
    const a = this.answers.get(memberId);
    if (!a || this.stage !== "feedback") return;
    const say = (t: string) => this.d.say(memberId, t);
    switch (a.step) {
      case "fun": {
        const f = funOf(text);
        if (f === null && !isSkip(text)) {
          if (!a.simpler) {
            a.simpler = true;
            await say("Just a number from 1 to 5, please (5 = loved it). Or say skip.");
            return;
          }
          await say("No worries, I'll skip the score.");
        } else if (f !== null) a.fun = f;
        a.step = "note";
        a.simpler = false;
        await say(CHANGE_QUESTION);
        return;
      }
      case "note": {
        if (isSkip(text)) return this.record(memberId, a, "", "Got it, nothing to change. Thanks!");
        a.note = text.trim().slice(0, 500);
        a.step = "share";
        a.simpler = false;
        await say(`I'll pass this to the Director for the next sprint: "${a.note}". OK to share it with the group?`);
        return;
      }
      case "share": {
        const r = await decideConsent({ question: "OK to share your playtest note with the group?", reply: text, about: "shares their playtest note with the group and the Director" }, this.d.consent);
        // The wait for the classifier: the playtest may have moved on (time's up, the form).
        if (a.step !== "share" || this.stage !== "feedback") return;
        if (r.answer === "yes") return this.record(memberId, a, a.note ?? "", "Shared. Thanks for playtesting!");
        if (r.answer === "no") return this.record(memberId, a, "", "Okay, I'll keep the note to myself and share only your score.");
        if (!a.simpler) {
          a.simpler = true;
          await say("Should I share your note with the group? Just say yes or no.");
          return;
        }
        return this.record(memberId, a, "", "I'll keep the note to myself to be safe, and share only your score.");
      }
      default:
        return;
    }
  }

  /**
   * The client's feedback form ({fun, note}, UI-5: tags): the member typed and sent it themselves, so it is shared as is.
   * UI-5 "Say more": keep the score and tags, and the buddy asks "One thing to change?" in chat instead.
   */
  async submit(memberId: string, fun?: number, note?: string, tags?: string[], more = false): Promise<Reply> {
    if (this.stage !== "playing" && this.stage !== "feedback") return { ok: false, note: "There is no playtest to give feedback on right now." };
    if (!this.d.board().members.some((m) => m.id === memberId)) return { ok: false, note: "Only party members give feedback." };
    const a = this.answers.get(memberId) ?? { step: "fun" as Step, simpler: false };
    if (a.step === "done") return { ok: false, note: "Your feedback for this version is already in." };
    // Checked before anything changes, so a refusal leaves the answer as it was.
    if (more && this.stage !== "feedback") return { ok: false, note: "Play first; your buddy asks once play time is up." };
    if (more && a.step === "share") return { ok: false, note: "Your buddy is waiting for your OK to share your note: answer in chat." };
    if (fun !== undefined) a.fun = fun;
    if (tags?.length) a.tags = [...new Set(tags)].slice(0, 4);
    this.answers.set(memberId, a);
    if (more) {
      a.step = "note";
      a.simpler = false;
      // Kept now, so the score and tags count even if time runs out before the chat answer (the note replaces it).
      this.provisional(memberId, a);
      await this.d.say(memberId, CHANGE_QUESTION);
      this.changed();
      return { ok: true };
    }
    await this.record(memberId, a, (note ?? "").trim().slice(0, 500), "Thanks! Your feedback is in.");
    return { ok: true };
  }

  /** UI-5 "Say more": the score and tags as a note with no words yet; record() replaces it. */
  private provisional(memberId: string, a: Answer): void {
    const n = this.version!;
    const h = this.d.store.load();
    const v = h.versions.find((x) => x.n === n);
    if (!v) return;
    const note: Note = { id: `v${n}-${memberId}`, version: n, memberId, text: "", at: this.now(), ...(a.fun ? { fun: a.fun } : {}), ...(a.tags?.length ? { tags: a.tags } : {}) };
    v.notes = [...v.notes.filter((x) => x.memberId !== memberId), note];
    this.d.store.save(h);
  }

  private async record(memberId: string, a: Answer, text: string, thanks: string): Promise<void> {
    if (a.step === "done" || (this.stage !== "playing" && this.stage !== "feedback")) return;
    a.step = "done";
    const n = this.version!;
    const h = this.d.store.load();
    const v = h.versions.find((x) => x.n === n);
    if (v) {
      const note: Note = { id: `v${n}-${memberId}`, version: n, memberId, text, at: this.now(), ...(a.fun ? { fun: a.fun } : {}), ...(a.tags?.length ? { tags: a.tags } : {}) };
      v.notes = [...v.notes.filter((x) => x.memberId !== memberId), note];
      this.d.store.save(h);
    }
    await this.d.say(memberId, thanks);
    this.changed();
    await this.checkDone();
  }

  /** Everyone connected answered: plan now (during play, early answers just wait). */
  private async checkDone(): Promise<void> {
    if (this.stage !== "feedback") return;
    const present = this.d.board().members.filter((m) => m.connected).map((m) => m.id);
    if (present.every((id) => this.answers.get(id)?.step === "done")) await this.finish();
  }

  // ------------------------------------------------------------ the next sprint

  private async finish(): Promise<void> {
    if (this.stage !== "feedback") return;
    this.stage = "proposing";
    for (const a of this.answers.values()) if (a.step !== "done") a.step = "done";
    this.changed();
    const v = this.d.store.load().versions.find((x) => x.n === this.version);
    const notes = (v?.notes ?? []).filter((n) => n.fun !== undefined || n.text || n.tags?.length);
    if (!notes.length) {
      this.stage = "failed";
      this.detail = "No feedback came in, so there is no next sprint to plan. Start another playtest any time.";
      this.sayAll(this.detail);
      this.changed();
      return;
    }
    try {
      this.proposal = await proposeSprint({ pitch: this.d.pitch(), version: this.version!, lanes: this.d.lanes(), notes }, this.d.sprintModel, (l) => this.log(l));
      this.stage = "proposed";
      this.changed();
      await this.d.onProposal(this.proposal, this.version!);
    } catch (e) {
      this.stage = "failed";
      this.detail = `The Director could not plan the next sprint: ${(e as Error).message}`.slice(0, 1000);
      this.log(this.detail);
      this.sayAll(this.detail);
    }
    this.changed();
  }

  // ------------------------------------------------------------ rollback

  /** Host only, after the client's confirm: the game's files go back to version n (a new commit). */
  rollback(actorId: string, n: number): Reply & { version?: Version } {
    const board = this.d.board();
    if (actorId !== board.party.hostId) return { ok: false, note: "Only the host can roll the game back." };
    if (this.running || this.busy) return { ok: false, note: "Wait for the playtest to finish before rolling back." };
    const h = this.d.store.load();
    const v = h.versions.find((x) => x.n === n);
    if (!v) return { ok: false, note: `There is no version ${n}.` };
    try {
      const r = gitRollback(this.d.gameDir, v.tag || tagFor(n), `Roll back to version ${n}`);
      // The live play page follows the files: the next freeze publishes what was rolled back to.
      this.d.preview.restore?.({ slug: this.d.slug, version: n });
      h.current = n;
      this.d.store.save(h);
      this.log(`rolled back to ${v.tag} (${r.how}, ${r.commit.slice(0, 10)})`);
      const host = board.members.find((m) => m.id === actorId)?.name ?? "The host";
      this.sayAll(`${host} rolled the game back to version ${n}. Its play link: ${v.playUrl}`);
      this.changed();
      return { ok: true, version: v };
    } catch (e) {
      this.log(`rollback failed: ${(e as Error).message}`);
      return { ok: false, note: `The rollback did not work: ${(e as Error).message}`.slice(0, 500) };
    }
  }

  // ------------------------------------------------------------ session views

  /** The session's `playtest` field. */
  view() {
    if (!this.stage || !this.version || !this.playUrl) return undefined;
    const members = this.d.board().members;
    return {
      stage: this.stage,
      version: this.version,
      playUrl: this.playUrl.slice(0, 2048),
      endsAt: Math.max(0, Math.round(this.endsAt)),
      responses: members.slice(0, 6).map((m) => {
        const a = this.answers.get(m.id);
        return { memberId: m.id, ...(a?.fun ? { fun: a.fun } : {}), done: a?.step === "done" };
      }),
      ...(this.detail ? { detail: this.detail.slice(0, 1000) } : {}),
    };
  }

  /** The session's `versions` field, oldest first. */
  versions() {
    const h = this.d.store.load();
    return h.versions.slice(-100).map((v) => {
      const avg = avgFun(v);
      return {
        n: v.n, tag: v.tag.slice(0, 64), buildId: v.buildId.slice(0, 64), playUrl: v.playUrl.slice(0, 2048), at: v.at, notes: v.notes.length, current: h.current === v.n,
        ...(avg !== undefined ? { avgFun: avg } : {}),
        ...(v.by ? { by: v.by.slice(0, 64) } : {}),
        ...(v.what ? { what: v.what.slice(0, 200) } : {}),
      };
    });
  }

  /** The notes of the version the proposal came from (for the session's `sprint`). */
  notes(): Note[] {
    return this.d.store.load().versions.find((x) => x.n === this.version)?.notes ?? [];
  }
}
