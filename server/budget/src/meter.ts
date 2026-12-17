// The host's budget meter for one party (T-32b): what was spent, what is
// left, per lane and per agent; a warning to the host at 80%; at 100% new
// build jobs wait in a queue until the host raises the budget (nothing is
// dropped); and cost asks: before a big job the buddies state an estimate and
// the job waits for the host's yes.
import type { CostAgent, CostEntry, CostStore } from "./store.ts";

/** The host is warned once the party has spent this share of its budget. */
export const WARN_AT = 0.8;

/** The bits of the Board the meter reads (structural: this package has no dependencies). */
export interface BoardLike {
  party: { hostId: string; budgetUsd: number };
  members: { id: string; name: string }[];
  lanes: { id: string; name: string; ownerId?: string }[];
}

/** How the meter talks to the party: the room's agents attach these (server/agents/buddy BuddyHub). */
export interface PartyHooks {
  board?(): BoardLike;
  /** A line from that member's buddy. */
  say?(memberId: string, text: string): void;
  /** The Board's "Budget" status line. */
  status?(text: string, pct: number): void;
}

export type Level = "ok" | "warn" | "full";

export interface Job {
  what: string;
  laneId?: string;
  taskId?: string;
  /** T-32c: what the job is expected to cost; default one harness task (taskUsd()). */
  usd?: number;
}

/** T-32c: a job's estimate is held against the budget until its cost is recorded or it ends. */
export type Release = () => void;

/** T-32c: a reservation nobody released (a caller that never ends its job) stops counting after this. */
export const RESERVATION_TTL_MS = 2 * 60 * 60 * 1000;

export interface CostAsk {
  id: string;
  what: string;
  usd: number;
  /** How many harness tasks (or images) the job has. */
  jobs: number;
  /** Who must say yes: the host. */
  memberId: string;
  at: number;
  /** The host said "not now": the job keeps waiting for a yes. */
  held: boolean;
}

export interface MeterView {
  partyId: string;
  budgetUsd: number;
  spentUsd: number;
  remainingUsd: number;
  /** spent / budget, 0..1+ (over 1 when a running job overshot). */
  used: number;
  level: Level;
  warnAt: number;
  perLane: { laneId: string; name: string; usd: number; tasks: number }[];
  perAgent: { agent: CostAgent; usd: number; label: string }[];
  /** The newest costs first, at most 20. */
  recent: { at: number; usd: number; agent: CostAgent; what?: string; laneId?: string; taskId?: string; memberId?: string }[];
  /** Jobs waiting for budget (100%, or their estimate does not fit in what is left). */
  waiting: { what: string; laneId?: string; taskId?: string; since: number; usd: number }[];
  /** T-32c: estimates of jobs running now, held against the budget until their cost is in. */
  reservedUsd: number;
  /** Estimates waiting for the host's yes. */
  asks: CostAsk[];
  /** What one harness task costs on average here (estimates use it). */
  taskUsd: number;
}

export interface MeterOptions {
  /** Cost of one harness task when the party has no history yet. 0 = free (dry runs): nothing asks. */
  taskUsd?: number;
  now?: () => number;
}

export const usd = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;

const AGENT_LABEL: Record<CostAgent, string> = {
  buddy: "Buddies",
  director: "Director",
  producer: "Producer",
  "art-director": "Art Director",
  studio: "Studio (builds)",
  assets: "Images",
  callout: "Call-outs",
  other: "Other",
  unscoped: "Not attributed",
};

interface Waiter extends Job {
  since: number;
  usd: number;
  go: (release: Release) => void;
}

interface Reservation {
  usd: number;
  taskId?: string;
  at: number;
}

interface AskState extends CostAsk {
  done: (yes: boolean) => void;
}

export class PartyBudget {
  hooks: PartyHooks = {};
  private entries?: CostEntry[];
  private spent = 0;
  private waiters: Waiter[] = [];
  private reservations = new Map<number, Reservation>();
  private reserveSeq = 0;
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private asks = new Map<string, AskState>();
  private askSeq = 0;
  /** The budget the 80% warning and the 100% notice were last sent for (once per budget). */
  private warnedFor?: number;
  private fullFor?: number;
  private blockedSaid = false;
  private lastStatus?: string;

  constructor(
    readonly partyId: string,
    private store: CostStore,
    private o: MeterOptions = {},
  ) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private load(): CostEntry[] {
    if (!this.entries) {
      this.entries = this.store.list(this.partyId);
      this.spent = this.entries.reduce((s, e) => s + e.usd, 0);
      // A restarted server does not warn again for a level the party already passed.
      const b = this.budgetUsd();
      if (b > 0 && this.spent >= WARN_AT * b) this.warnedFor = b;
      if (b > 0 && this.spent >= b) this.fullFor = b;
    }
    return this.entries;
  }

  budgetUsd(): number {
    return this.store.budget(this.partyId) ?? this.hooks.board?.().party.budgetUsd ?? 0;
  }

  spentUsd(): number {
    this.load();
    return this.spent;
  }

  /** ok, warn (80% or more spent) or full (all of it). Nothing spent is always ok, so free dry runs never wait. */
  level(): Level {
    const b = this.budgetUsd();
    const s = this.spentUsd();
    if (!(s > 0)) return "ok";
    if (s >= b) return "full";
    if (s >= WARN_AT * b) return "warn";
    return "ok";
  }

  /** Cost of one harness task: the party's own average once it has two, else the default. */
  taskUsd(): number {
    const per = new Map<string, number>();
    for (const e of this.load()) if (e.agent === "studio" && e.taskId) per.set(e.taskId, (per.get(e.taskId) ?? 0) + e.usd);
    const runs = [...per.values()].filter((v) => v > 0);
    if (runs.length >= 2) return runs.reduce((a, b) => a + b, 0) / runs.length;
    return this.o.taskUsd ?? 0;
  }

  private host(): string | undefined {
    return this.hooks.board?.().party.hostId;
  }

  private hostName(): string {
    const b = this.hooks.board?.();
    return b?.members.find((m) => m.id === b.party.hostId)?.name ?? "The host";
  }

  private tellHost(text: string): void {
    const h = this.host();
    if (h) this.hooks.say?.(h, text);
  }

  private tellOthers(text: string): void {
    const b = this.hooks.board?.();
    for (const m of b?.members ?? []) if (m.id !== b?.party.hostId) this.hooks.say?.(m.id, text);
  }

  private statusLine(): void {
    const b = this.budgetUsd();
    const s = this.spentUsd();
    const pct = b > 0 ? Math.min(100, Math.round((100 * s) / b)) : 100;
    // One line per whole percent (or queue change), not one per model call.
    const key = `${pct}|${this.waiters.length}|${b}`;
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    const waiting = this.waiters.length ? `; ${this.waiters.length} job${this.waiters.length === 1 ? "" : "s"} waiting for budget` : "";
    this.hooks.status?.(`${usd(s)} of ${usd(b)} used${waiting}`, pct);
  }

  /** One cost. Crossing 80% warns the host once; reaching 100% says new jobs will wait. */
  record(e: Omit<CostEntry, "partyId" | "at"> & { at?: number }): void {
    if (!(e.usd > 0) || !Number.isFinite(e.usd)) return;
    const entry: CostEntry = { ...e, partyId: this.partyId, at: e.at ?? this.now() };
    this.load().push(entry);
    this.spent += entry.usd;
    this.store.add(entry);
    // T-32c: a harness task's real cost replaces its estimate.
    let freed = false;
    if (entry.agent === "studio" && entry.taskId) for (const [k, r] of this.reservations) if (r.taskId === entry.taskId) freed = this.reservations.delete(k);
    this.check();
    if (freed) this.pump();
  }

  private check(): void {
    const b = this.budgetUsd();
    const s = this.spent;
    const lvl = this.level();
    if (lvl !== "ok" && this.warnedFor !== b && s < b) {
      this.warnedFor = b;
      this.tellHost(`Heads up: this party has used ${usd(s)} of your ${usd(b)} budget (${Math.round((100 * s) / Math.max(b, 1e-9))}%). At ${usd(b)}, new build jobs wait until you raise it (Party tab, Budget).`);
    }
    if (lvl === "full" && this.fullFor !== b) {
      this.fullFor = b;
      this.warnedFor = b;
      this.tellHost(`The budget is used up (${usd(s)} of ${usd(b)}). New build jobs wait until you raise it in the Party tab. Nothing is lost: they start as soon as you do.`);
    }
    this.statusLine();
  }

  /** T-32c: estimates of running jobs still held against the budget. */
  reservedUsd(): number {
    const cut = this.now() - RESERVATION_TTL_MS;
    let sum = 0;
    let expired = false;
    for (const [k, r] of this.reservations) {
      if (r.at < cut) expired = this.reservations.delete(k);
      else sum += r.usd;
    }
    // An expired hold frees room: let waiting jobs try again (after this call, not inside it).
    if (expired && this.waiters.length) queueMicrotask(() => this.pump());
    return sum;
  }

  /** While jobs wait behind holds, look again when the oldest hold expires (nothing else may wake them). */
  private armExpiry(): void {
    if (this.expiryTimer || !this.waiters.length || !this.reservations.size) return;
    const oldest = Math.min(...[...this.reservations.values()].map((r) => r.at));
    const ms = Math.max(0, oldest + RESERVATION_TTL_MS - this.now()) + 1000;
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = undefined;
      this.reservedUsd();
      this.pump();
      this.armExpiry();
    }, ms);
    this.expiryTimer.unref?.();
  }

  /** The estimate a job is admitted on: its own, else one harness task here. */
  estimate(job: Partial<Job>): number {
    const u = Number(job.usd ?? this.taskUsd());
    return Number.isFinite(u) && u > 0 ? u : 0;
  }

  /**
   * T-32c admission control: may a job of this estimate start now? Not when
   * the budget is used up, and not when spent + the estimates of running jobs
   * + this estimate would pass the budget. Free jobs (dry runs) only wait at 100%.
   */
  fits(estUsd: number): boolean {
    if (this.level() === "full") return false;
    if (!(estUsd > 0)) return true;
    return this.spentUsd() + this.reservedUsd() + estUsd <= this.budgetUsd() + 1e-9;
  }

  /** Would this job wait if it asked to start now (behind the line, or not fitting)? */
  wouldWait(job: Partial<Job>): boolean {
    const est = this.estimate(job);
    return (this.waiters.length > 0 && est > 0) || !this.fits(est);
  }

  private reserve(usd: number, taskId?: string): Release {
    if (!(usd > 0)) return () => undefined;
    const k = ++this.reserveSeq;
    this.reservations.set(k, { usd, at: this.now(), ...(taskId ? { taskId } : {}) });
    return () => {
      if (this.reservations.delete(k)) this.pump();
    };
  }

  /** Starts waiting jobs, oldest first, while each one fits. */
  private pump(): number {
    let started = 0;
    while (this.waiters.length && this.fits(this.waiters[0].usd)) {
      const w = this.waiters.shift()!;
      started++;
      w.go(this.reserve(w.usd, w.taskId));
    }
    if (!this.waiters.length) this.blockedSaid = false;
    if (started) this.statusLine();
    return started;
  }

  /**
   * A new job (a harness task, a call-out fix) asks to start. It starts now
   * when its estimate fits in what is left (spent + running estimates +
   * this one <= budget); otherwise it waits in line, the host is asked to
   * raise the budget, and it starts once it fits. Nothing is dropped. The
   * returned release ends the job's hold on the budget (its recorded cost
   * replaces the estimate; a harness task's cost does that by itself).
   * Spend past the estimate is bounded by the harness's per-task turn and
   * spend caps (server/harness budget.ts).
   */
  admit(job: Job): Promise<Release> {
    const est = this.estimate(job);
    if (!this.wouldWait({ usd: est })) return Promise.resolve(this.reserve(est, job.taskId));
    return new Promise((go) => {
      this.waiters.push({ ...job, usd: est, since: this.now(), go });
      this.armExpiry();
      if (!this.blockedSaid) {
        this.blockedSaid = true;
        const b = this.budgetUsd();
        const left = Math.max(0, b - this.spentUsd() - this.reservedUsd());
        const why =
          this.level() === "full"
            ? `the budget is used up (${usd(this.spentUsd())} of ${usd(b)})`
            : `it needs about ${usd(est)} and only ${usd(left)} of your ${usd(b)} budget is left`;
        this.tellHost(`"${job.what.slice(0, 80)}" is waiting: ${why}. Raise the budget in the Party tab and the studio picks up again.`);
        this.tellOthers(`The studio is paused: the party's budget can't cover the next job. ${this.hostName()} can raise it.`);
      }
      this.statusLine();
    });
  }

  get waiting(): number {
    return this.waiters.length;
  }

  /** The host sets a new budget; jobs waiting start when it is above what was spent. */
  raise(newUsd: number): { ok: boolean; started: number; error?: string } {
    if (!Number.isFinite(newUsd) || newUsd < 0 || newUsd > 10_000) return { ok: false, started: 0, error: "the budget must be between $0 and $10,000" };
    const before = this.budgetUsd();
    this.store.setBudget(this.partyId, Math.round(newUsd * 100) / 100, this.now());
    const after = this.budgetUsd();
    if (this.level() === "ok") this.warnedFor = undefined;
    if (this.level() !== "full") this.fullFor = undefined;
    const started = this.pump();
    if (after !== before) {
      const line = `${this.hostName()} ${after > before ? "raised" : "set"} the budget to ${usd(after)}.${started ? ` ${started} waiting job${started === 1 ? "" : "s"} start${started === 1 ? "s" : ""} now.` : ""}`;
      const b = this.hooks.board?.();
      for (const m of b?.members ?? []) this.hooks.say?.(m.id, line);
    }
    this.check();
    return { ok: true, started };
  }

  // ------------------------------------------------------------ cost asks

  /**
   * Before a big job: an estimate the host must say yes to. Resolves true on
   * a yes; a "not now" keeps it waiting (held) for a later yes. The caller
   * says the estimate in chat; the meter shows it with Yes and Not now.
   */
  ask(a: { what: string; usd: number; jobs: number; memberId?: string }): { id: string; answer: Promise<boolean> } {
    const id = `ask-${++this.askSeq}`;
    const memberId = a.memberId ?? this.host() ?? "";
    let done!: (yes: boolean) => void;
    const answer = new Promise<boolean>((r) => (done = r));
    this.asks.set(id, { id, what: a.what, usd: a.usd, jobs: a.jobs, memberId, at: this.now(), held: false, done });
    return { id, answer };
  }

  /** The open asks for a member (oldest first). */
  asksFor(memberId: string): CostAsk[] {
    return [...this.asks.values()].filter((a) => a.memberId === memberId).map(publicAsk);
  }

  /** yes: the job starts. no: it stays waiting ("not now"). Only the asked member answers. */
  answer(id: string, memberId: string, yes: boolean): { ok: boolean; error?: string } {
    const a = this.asks.get(id);
    if (!a) return { ok: false, error: "that estimate is no longer waiting" };
    if (a.memberId !== memberId) return { ok: false, error: "only the host answers cost estimates" };
    if (!yes) {
      a.held = true;
      return { ok: true };
    }
    this.asks.delete(id);
    a.done(true);
    return { ok: true };
  }

  /** Drop an ask without running its job (a new round, a rollback). */
  cancel(id: string): void {
    const a = this.asks.get(id);
    if (!a) return;
    this.asks.delete(id);
    a.done(false);
  }

  view(): MeterView {
    const entries = this.load();
    const b = this.budgetUsd();
    const s = this.spent;
    const board = this.hooks.board?.();
    const lanes = new Map<string, { usd: number; tasks: Set<string> }>();
    const agents = new Map<CostAgent, number>();
    for (const e of entries) {
      agents.set(e.agent, (agents.get(e.agent) ?? 0) + e.usd);
      if (e.laneId) {
        const l = lanes.get(e.laneId) ?? { usd: 0, tasks: new Set<string>() };
        l.usd += e.usd;
        if (e.taskId) l.tasks.add(e.taskId);
        lanes.set(e.laneId, l);
      }
    }
    const round = (n: number) => Math.round(n * 10_000) / 10_000;
    return {
      partyId: this.partyId,
      budgetUsd: b,
      spentUsd: round(s),
      remainingUsd: round(Math.max(0, b - s)),
      used: b > 0 ? round(s / b) : s > 0 ? 1 : 0,
      level: this.level(),
      warnAt: WARN_AT,
      perLane: [...lanes].map(([laneId, l]) => ({ laneId, name: board?.lanes.find((x) => x.id === laneId)?.name ?? laneId, usd: round(l.usd), tasks: l.tasks.size })).sort((x, y) => y.usd - x.usd),
      perAgent: [...agents].map(([agent, v]) => ({ agent, usd: round(v), label: AGENT_LABEL[agent] ?? agent })).sort((x, y) => y.usd - x.usd),
      recent: entries
        .slice(-20)
        .reverse()
        .map((e) => ({ at: e.at, usd: round(e.usd), agent: e.agent, ...(e.what ? { what: e.what } : {}), ...(e.laneId ? { laneId: e.laneId } : {}), ...(e.taskId ? { taskId: e.taskId } : {}), ...(e.memberId ? { memberId: e.memberId } : {}) })),
      waiting: this.waiters.map((w) => ({ what: w.what, since: w.since, usd: round(w.usd), ...(w.laneId ? { laneId: w.laneId } : {}), ...(w.taskId ? { taskId: w.taskId } : {}) })),
      reservedUsd: round(this.reservedUsd()),
      asks: [...this.asks.values()].map(publicAsk),
      taskUsd: round(this.taskUsd()),
    };
  }
}

function publicAsk(a: AskState | CostAsk): CostAsk {
  const { id, what, usd: u, jobs, memberId, at, held } = a;
  return { id, what, usd: u, jobs, memberId, at, held };
}
