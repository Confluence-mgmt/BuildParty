// The call-out router (T-21). A friend points at a thing in the live world
// and says what's wrong; the router:
//   1. saves the screenshot, routes bp_id -> scene file -> lane (route.ts);
//   2. drafts a confirm line, a task title and acceptance checks (Sonnet with
//      the screenshot, else built-in wording) and has the caller's buddy ask
//      the confirm line ("Make the slime slower?");
//   3. on a yes, adds the task to that lane (Board addTask, which keeps the
//      plan approved), tells the lane owner's buddy when a friend owns it,
//      and hands the task to the lane's agent (the harness runner);
//   4. when the task is done and the live world has it (T-20 calls
//      worldUpdated(); without waitForWorld a done task counts), the
//      caller's buddy says "Fixed, take a look".
// Unmapped objects go to the Director's "Call-outs" lane.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DIRECTOR, type BoardState, type Callout, type CalloutChip, type CalloutRequest, type Gate } from "@buildparty/protocol";
import type { ActionResult, BoardEvent } from "@buildparty/board";
import { decideConsent, type ConsentClassifier } from "../../buddy/src/consent.ts";
import { draftCallout, MODEL_TIMEOUT_MS, within, type CalloutModel, type Draft } from "./model.ts";
import { DIRECTOR_LANE, gamePath, OwnershipMemory, routeCallout, thingName, type Route } from "./route.ts";
import { screenshotProblem, type ShotStore } from "./shots.ts";
import { budgets, withCost } from "../../../budget/src/registry.ts";

/** At most this many call-outs per person wait for a yes at once. */
export const MAX_WAITING_PER_MEMBER = 3;
/** The session shows the newest call-outs, at most this many (protocol cap). */
export const MAX_LISTED = 50;
/** Unclear answers before a call-out is dropped. */
export const MAX_REASKS = 2;

export const CHIP_WORDS: Record<CalloutChip, string> = {
  "too-fast": "too fast",
  "wrong-color": "wrong color",
  "too-big": "too big",
  broken: "broken",
};

/** What the lane's agent gets: one task, with the call-out's evidence. */
export interface CalloutJob {
  calloutId: string;
  taskId: string;
  laneId: string;
  title: string;
  /** The task text for `harness run --task`. */
  task: string;
  acceptance: string[];
  /** The screenshot file on disk, when there is one. */
  screenshotPath?: string;
}

/**
 * `liveFailed` (T-20b): the change passed its gates but could not go live in
 * the world (the world rolled back); the caller hears it is still being
 * worked on rather than that its checks failed.
 */
export type CalloutRunner = (job: CalloutJob) => Promise<{ ok: boolean; gate?: Gate; detail?: string; liveFailed?: string }>;

export interface RouterOptions {
  board(): BoardState;
  act(action: "addTask" | "setTaskStatus" | "pushStatus", input: unknown): ActionResult;
  /** A line from `memberId`'s buddy to that member. */
  say(memberId: string, text: string): void | Promise<void>;
  model?: CalloutModel;
  consent?: ConsentClassifier;
  /** Model calls (draft, consent) slower than this fall back to built-in wording / "unsure". Default 20 s. */
  modelTimeoutMs?: number;
  shots?: ShotStore;
  /** The lane's agent; absent: the task waits on the Board for the lane's next build. */
  run?: CalloutRunner;
  /** False while the lane's agent cannot start (no game yet, a build running): the task waits for kick(). */
  ready?(): boolean;
  /**
   * T-26: run different lanes' call-outs at the same time (one at a time per
   * lane). Only when every run goes through the game's merge queue, the one
   * writer of the game folder. Default: one at a time for the whole party.
   */
  parallelLanes?: boolean;
  /** True once T-20 calls worldUpdated() after a live reload; false: a done task is "Fixed" at once. */
  waitForWorld?: boolean;
  pitch?(): string | undefined;
  /** JSON file that keeps call-outs and remembered ownership across restarts. */
  file?: string;
  onChange?(): void;
  log?(line: string): void;
  now?(): number;
  newId?(): string;
}

export type SubmitResult = { ok: true; callout: Callout } | { ok: false; code: "unknown-member" | "too-many" | "bad-screenshot"; note: string };

interface Rec {
  callout: Callout;
  title: string;
  acceptance: string[];
  thing: string;
  said: string;
  route: Route;
  draftBy: Draft["by"];
  reasks: number;
  shotPath?: string;
  awaitingWorld?: boolean;
  /** T-20b: the fix passed its gates but did not go live (the world rolled back). */
  liveFailed?: string;
}

const randomId = () => {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  return `co_${[...randomBytes(12)].map((b) => a[b % a.length]).join("")}`;
};

export class CalloutRouter {
  private recs: Rec[] = [];
  memory = new OwnershipMemory();
  /** Mutations (submit, answers, Board events) run one at a time. */
  private chain: Promise<unknown> = Promise.resolve();
  /** Lane agents run one task at a time, outside the chain. */
  private runs: Promise<unknown> = Promise.resolve();
  /** The last run queued per lane (one key, "", unless parallelLanes). */
  private laneRuns = new Map<string, Promise<unknown>>();

  constructor(private o: RouterOptions) {
    this.load();
  }

  // ---------------------------------------------------------------- public

  /** A call-out from the sheet: saved, routed, drafted, and the caller's buddy asks to confirm. */
  submit(memberId: string, req: CalloutRequest): Promise<SubmitResult> {
    // T-32b: the draft's model call (Sonnet with the screenshot) goes on the party's meter.
    return withCost({ partyId: this.o.board().party.id, agent: "callout", memberId }, () => this.submitNow(memberId, req));
  }

  private submitNow(memberId: string, req: CalloutRequest): Promise<SubmitResult> {
    return this.serial(() => this.doSubmit(memberId, req));
  }

  /** True while `memberId` has a call-out waiting for a yes or no (their next chat line is the answer). */
  wants(memberId: string): boolean {
    return this.recs.some((r) => r.callout.memberId === memberId && r.callout.status === "confirming");
  }

  /**
   * The caller's answer to the confirm line. Resolves false when, by the time
   * the line's turn came, nothing was waiting (pass the line to the buddy then).
   */
  hear(memberId: string, text: string): Promise<boolean> {
    return this.serial(() => this.doHear(memberId, text));
  }

  /** Board events: claims teach ownership; a call-out task done or failed updates its call-out. */
  onBoardEvents(events: BoardEvent[]): Promise<void> {
    return this.serial(async () => {
      let changed = false;
      for (const e of events) {
        if (e.type === "path-claimed") {
          this.memory.claimed(e.path, e.laneId);
          changed = true;
        } else if (e.type === "task-status") {
          const rec = this.recs.find((r) => r.callout.taskId === e.taskId);
          if (rec) changed = this.taskMoved(rec, e.status) || changed;
        } else if (e.type === "member-left") {
          // Nobody is left to say yes: their unconfirmed call-outs go.
          for (const rec of this.recs) {
            if (rec.callout.memberId === e.memberId && rec.callout.status === "confirming") {
              rec.callout.status = "dropped";
              changed = true;
            }
          }
        }
      }
      if (changed) this.changed();
    });
  }

  /** T-20b: tasks whose change is live although their Board task is not done yet (the reload came first). */
  private liveTasks = new Set<string>();

  /**
   * T-20: the live world runs a new version (world.reloaded). With task ids
   * (T-20b), only the call-outs of those tasks are announced ("Fixed, take a
   * look!"): the version that contains their fix is live; a task that is not
   * done yet is remembered and announced when it is. Without ids (a world
   * that just started runs everything merged), every done call-out is.
   */
  worldUpdated(taskIds?: string[]): Promise<void> {
    return this.serial(async () => {
      let n = 0;
      const ids = taskIds ? new Set(taskIds) : undefined;
      for (const rec of this.recs) {
        const id = rec.callout.taskId;
        if (ids && (!id || !ids.has(id))) continue;
        if (rec.awaitingWorld) (this.fixed(rec), n++);
        else if (id && rec.callout.status === "open") this.liveTasks.add(id);
      }
      if (n) this.changed();
    });
  }

  /** Hands every waiting call-out task (todo) to its lane's agent again, e.g. after a build. */
  kick(): void {
    for (const rec of this.recs) if (rec.callout.status === "open" && rec.callout.taskId) this.queueRun(rec);
  }

  /** The newest call-outs for the session, oldest first. */
  list(): Callout[] {
    return this.recs.slice(-MAX_LISTED).map((r) => structuredClone(r.callout));
  }

  /** Resolves when queued work and lane runs have finished (tests). */
  async settled(): Promise<void> {
    for (;;) {
      const c = this.chain;
      const r = this.runs;
      await c.catch(() => undefined);
      await r.catch(() => undefined);
      if (c === this.chain && r === this.runs) return;
    }
  }

  // ---------------------------------------------------------------- submit

  private async doSubmit(memberId: string, req: CalloutRequest): Promise<SubmitResult> {
    const board = this.o.board();
    if (!board.members.some((m) => m.id === memberId)) return { ok: false, code: "unknown-member", note: "you are not in this party" };
    // A screenshot that is not a real image is refused (T-24c), not silently dropped.
    const badShot = req.screenshot ? screenshotProblem(req.screenshot) : undefined;
    if (badShot) return { ok: false, code: "bad-screenshot", note: `${badShot}: take the call-out again` };
    const waiting = this.recs.filter((r) => r.callout.memberId === memberId && r.callout.status === "confirming").length;
    if (waiting >= MAX_WAITING_PER_MEMBER) {
      return { ok: false, code: "too-many", note: "Answer your buddy about your last call-outs first (yes or no)." };
    }
    const id = this.o.newId?.() ?? randomId();
    let shot: { url: string; path: string } | undefined;
    if (req.screenshot && this.o.shots) {
      try {
        shot = this.o.shots.save(id, req.screenshot);
      } catch (e) {
        this.log(`call-out ${id}: screenshot not saved: ${(e as Error).message}`);
      }
    }
    const target = { objectId: req.objectId, scene: gamePath(req.scene), script: gamePath(req.script) };
    const route = routeCallout(board, target, this.memory);
    const laneName = route.laneId ? (board.lanes.find((l) => l.id === route.laneId)?.name ?? route.laneId) : "the Director";
    const thing = thingName(req.objectId, req.label);
    const said = [req.text.trim(), ...req.chips.map((c) => CHIP_WORDS[c])].filter(Boolean).join("; ").slice(0, 4000);
    const draft = await draftCallout(
      {
        text: req.text,
        chips: req.chips,
        thing,
        objectId: req.objectId,
        scene: target.scene,
        laneName,
        pitch: this.o.pitch?.(),
        screenshot: req.screenshot ? dataUrlImage(req.screenshot) : undefined,
      },
      this.o.model,
      (l) => this.log(l),
      this.o.modelTimeoutMs ?? MODEL_TIMEOUT_MS,
    );
    const callout: Callout = {
      id,
      memberId,
      text: said,
      ...(shot ? { screenshotUrl: shot.url } : {}),
      ...(req.pos ? { pos: req.pos } : {}),
      ...(req.objectId ? { objectId: req.objectId } : {}),
      routedTo: route.via === "director" ? DIRECTOR : route.laneId!,
      ...(req.chips.length ? { chips: req.chips } : {}),
      ...(req.label ? { label: req.label } : {}),
      ...(target.scene ? { scene: target.scene } : {}),
      ...(target.script ? { script: target.script } : {}),
      ...(req.marker ? { marker: req.marker } : {}),
      status: "confirming",
      confirm: draft.confirm.slice(0, 280),
      at: this.now(),
    };
    const rec: Rec = { callout, title: draft.title, acceptance: draft.acceptance, thing, said, route, draftBy: draft.by, reasks: 0, shotPath: shot?.path };
    this.recs.push(rec);
    this.trim();
    this.log(`call-out ${id} from ${memberId} on ${req.objectId ?? "nothing"} -> ${callout.routedTo} (${route.via}), draft by ${draft.by}`);
    // Only the oldest waiting call-out is asked; the next one is asked after an answer.
    if (waiting === 0) await this.o.say(memberId, draft.confirm);
    this.changed();
    return { ok: true, callout: structuredClone(callout) };
  }

  // ---------------------------------------------------------------- answers

  private async doHear(memberId: string, text: string): Promise<boolean> {
    const rec = this.recs.find((r) => r.callout.memberId === memberId && r.callout.status === "confirming");
    if (!rec) return false;
    const consent = this.o.consent;
    const ms = this.o.modelTimeoutMs ?? MODEL_TIMEOUT_MS;
    const timed: ConsentClassifier | undefined = consent && { classify: (req) => within(consent.classify(req), ms, "the consent reader") };
    const { answer } = await decideConsent({ question: rec.callout.confirm ?? "", reply: text, about: "makes a task for the game's builders" }, timed);
    if (answer === "yes") {
      await this.accept(rec);
    } else if (answer === "no") {
      rec.callout.status = "dropped";
      await this.o.say(memberId, "OK, I dropped that call-out. Point at it again any time.");
    } else if (rec.reasks >= MAX_REASKS) {
      rec.callout.status = "dropped";
      await this.o.say(memberId, "I'll leave that call-out for now. Point at it again when you want it changed.");
    } else {
      rec.reasks++;
      await this.o.say(memberId, `Just yes or no: ${rec.callout.confirm}`);
      this.changed();
      return true;
    }
    const next = this.recs.find((r) => r.callout.memberId === memberId && r.callout.status === "confirming");
    if (next) await this.o.say(memberId, next.callout.confirm ?? "");
    this.changed();
    return true;
  }

  private async accept(rec: Rec): Promise<void> {
    const c = rec.callout;
    const board = this.o.board();
    let laneId = rec.route.laneId;
    let newLane: { id: string; name: string } | undefined;
    if (!laneId || !board.lanes.some((l) => l.id === laneId)) {
      laneId = DIRECTOR_LANE.id;
      if (!board.lanes.some((l) => l.id === laneId)) newLane = { ...DIRECTOR_LANE };
    }
    const taskId = `t-${c.id}`;
    const r = this.o.act("addTask", {
      task: { id: taskId, laneId, title: rec.title.slice(0, 200), acceptance: rec.acceptance, agent: `lane:${laneId}` },
      ...(newLane ? { lane: newLane } : {}),
    });
    if (!r.ok) {
      c.status = "failed";
      this.log(`call-out ${c.id}: addTask refused: ${r.error.code} ${r.error.message}`);
      await this.o.say(c.memberId, "I couldn't turn that call-out into a task. Try pointing at it again.");
      return;
    }
    const after = this.o.board();
    const lane = after.lanes.find((l) => l.id === laneId)!;
    const ownerId = lane.ownerId ?? DIRECTOR;
    c.status = "open";
    c.taskId = taskId;
    c.laneId = laneId;
    if (laneId !== DIRECTOR_LANE.id) this.memory.routed(c.objectId, laneId);
    const caller = after.members.find((m) => m.id === c.memberId);
    const who = ownerId === DIRECTOR || laneId === DIRECTOR_LANE.id ? "The Director" : ownerId === c.memberId ? `Your ${lane.name} lane's agent` : `The ${lane.name} lane's agent`;
    await this.o.say(c.memberId, `Got it: "${rec.title}". ${who} is on it; I'll tell you when it's fixed.`);
    if (ownerId !== DIRECTOR && ownerId !== c.memberId && after.members.some((m) => m.id === ownerId)) {
      await this.o.say(ownerId, `${caller?.name ?? "A friend"} called out the ${rec.thing} in your ${lane.name} lane: "${rec.said.slice(0, 200)}". It's a task now: ${rec.title}.`);
    }
    this.o.act("pushStatus", { agent: laneId === DIRECTOR_LANE.id ? DIRECTOR : `lane:${laneId}`, text: `Call-out from ${caller?.name ?? "a friend"}: ${rec.title}`.slice(0, 280), pct: 0 });
    this.queueRun(rec);
  }

  // ---------------------------------------------------------------- the lane's agent

  private queueRun(rec: Rec): void {
    const run = this.o.run;
    if (!run) return;
    // T-26: with the merge queue as the game's only writer, each lane's agent runs on its own;
    // otherwise (one shared folder) call-outs run one at a time.
    const key = this.o.parallelLanes ? (this.o.board().tasks.find((t) => t.id === rec.callout.taskId)?.laneId ?? "") : "";
    const prev = this.laneRuns.get(key) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const c = rec.callout;
        const st = this.o.board();
        const task = st.tasks.find((t) => t.id === c.taskId);
        if (!task || task.status !== "todo") return;
        if (!st.party.planApproved || this.o.ready?.() === false) {
          this.log(`call-out ${c.id}: the lane's agent can't start yet; the task waits on the Board`);
          return;
        }
        // T-32b/T-32c: the fix waits in line while its estimate does not fit in what is left of the budget.
        const meter = budgets.party(st.party.id);
        const job = { what: task.title, laneId: task.laneId, taskId: task.id };
        if (meter.wouldWait(job)) this.o.act("pushStatus", { agent: `lane:${task.laneId}`, text: `${task.title.slice(0, 200)}: waiting for budget (the host can raise it)`, pct: 0 });
        // T-32c: the fix holds its estimate until it ends; release frees it (its recorded cost frees it too).
        const release = await meter.admit(job);
        const doing = this.o.act("setTaskStatus", { taskId: task.id, status: "doing" });
        if (!doing.ok) {
          release();
          return this.log(`call-out ${c.id}: could not start: ${doing.error.code}`);
        }
        let out: Awaited<ReturnType<CalloutRunner>>;
        try {
          // T-32b: the fix's harness cost is stored for its task and lane.
          out = await withCost({ partyId: st.party.id, agent: "studio", laneId: task.laneId, taskId: task.id, what: task.title }, () => run({
            calloutId: c.id,
            taskId: task.id,
            laneId: task.laneId,
            title: task.title,
            task: this.taskText(rec),
            acceptance: task.acceptance,
            ...(rec.shotPath ? { screenshotPath: rec.shotPath } : {}),
          }));
        } catch (e) {
          out = { ok: false, detail: (e as Error).message };
        } finally {
          release();
        }
        const pass: Gate = { build: "pass", playtest: "pass", reviewer: "pass" };
        if (out.ok) {
          const gate = out.gate ?? pass;
          this.o.act("setTaskStatus", { taskId: task.id, status: "review", gate });
          const fin = this.o.act("setTaskStatus", { taskId: task.id, status: "done", gate });
          if (!fin.ok) this.o.act("setTaskStatus", { taskId: task.id, status: "failed", gate });
        } else {
          if (out.liveFailed) rec.liveFailed = out.liveFailed;
          this.o.act("setTaskStatus", { taskId: task.id, status: "failed", ...(out.gate ? { gate: out.gate } : {}) });
          this.log(`call-out ${c.id}: the lane's agent failed: ${out.detail ?? "no detail"}`);
        }
        // The Board events reach onBoardEvents too; this makes the outcome certain without them.
        const now = this.o.board().tasks.find((t) => t.id === task.id)?.status;
        if (now) await this.serial(async () => (this.taskMoved(rec, now) ? this.changed() : undefined));
      });
    this.laneRuns.set(key, next);
    const all = this.runs;
    this.runs = Promise.all([all.catch(() => undefined), next.catch(() => undefined)]);
  }

  /** The harness task text: what the caller asked, the thing, its files and the screenshot. */
  private taskText(rec: Rec): string {
    const c = rec.callout;
    const where = [c.objectId ? `node bp_id "${c.objectId}"` : "", c.scene ? `scene ${c.scene}` : "", c.script ? `script ${c.script}` : ""].filter(Boolean).join(", ");
    return [
      `${rec.title}.`,
      `A player called out the ${rec.thing} in the live world${where ? ` (${where})` : ""} and said: "${rec.said.slice(0, 500)}".`,
      rec.shotPath ? `Their screenshot (the spot they pointed at is marked in the call-out): ${rec.shotPath}` : "",
      "Change only that; keep everything else as it is.",
    ]
      .filter(Boolean)
      .join(" ");
  }

  /** Returns true when the call-out changed. */
  private taskMoved(rec: Rec, status: string): boolean {
    const c = rec.callout;
    if (status === "done" && c.status === "open" && !rec.awaitingWorld) {
      const live = c.taskId !== undefined && this.liveTasks.delete(c.taskId);
      if (this.o.waitForWorld && !live) rec.awaitingWorld = true;
      else this.fixed(rec);
      return true;
    }
    if (status === "failed" && c.status === "open") {
      c.status = "failed";
      if (c.taskId) this.liveTasks.delete(c.taskId);
      const said = rec.liveFailed
        ? `The fix for the ${rec.thing} passed its checks but couldn't go live in the world yet (${rec.liveFailed.split("\n")[0]!.slice(0, 160)}). It's still being worked on.`
        : `The fix for the ${rec.thing} didn't pass its checks yet. It's still on the Board.`;
      rec.liveFailed = undefined;
      void this.o.say(c.memberId, said);
      return true;
    }
    if ((status === "todo" || status === "doing") && c.status === "failed") {
      c.status = "open"; // retried
      return true;
    }
    return false;
  }

  private fixed(rec: Rec): void {
    rec.awaitingWorld = false;
    rec.callout.status = "fixed";
    void this.o.say(rec.callout.memberId, `Fixed, take a look! (${rec.title.replace(/^Call-out:\s*/, "")})`);
  }

  // ---------------------------------------------------------------- helpers

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.catch(() => undefined).then(fn);
    this.chain = p.catch((e) => this.log(`call-out router: ${(e as Error).message}`));
    return p;
  }

  /** Keeps open and waiting call-outs; drops the oldest closed ones past the list cap. */
  private trim(): void {
    const closed = (r: Rec) => r.callout.status === "fixed" || r.callout.status === "dropped";
    while (this.recs.length > MAX_LISTED) {
      const i = this.recs.findIndex(closed);
      if (i < 0) break;
      this.recs.splice(i, 1);
    }
  }

  private changed(): void {
    this.save();
    this.o.onChange?.();
  }

  private now(): number {
    return Math.round(this.o.now?.() ?? Date.now());
  }

  private log(line: string): void {
    this.o.log?.(line);
  }

  private save(): void {
    const f = this.o.file;
    if (!f) return;
    try {
      mkdirSync(dirname(f), { recursive: true });
      const { recs, memory } = this;
      writeFileSync(`${f}.tmp`, JSON.stringify({ version: 1, recs, memory: memory.toJSON() }));
      renameSync(`${f}.tmp`, f);
    } catch (e) {
      this.log(`call-outs not saved: ${(e as Error).message}`);
    }
  }

  private load(): void {
    const f = this.o.file;
    if (!f || !existsSync(f)) return;
    try {
      const j = JSON.parse(readFileSync(f, "utf8")) as { version: number; recs?: Rec[]; memory?: Parameters<typeof OwnershipMemory.from>[0] };
      this.recs = Array.isArray(j.recs) ? j.recs : [];
      this.memory = OwnershipMemory.from(j.memory);
    } catch (e) {
      this.log(`call-outs not loaded (starting empty): ${(e as Error).message}`);
    }
  }
}

/** `data:image/jpeg;base64,...` to the model's image block, or undefined. */
export function dataUrlImage(url: string): { mediaType: "image/jpeg" | "image/png"; base64: string } | undefined {
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(url);
  return m ? { mediaType: m[1] as "image/jpeg" | "image/png", base64: m[2] } : undefined;
}
