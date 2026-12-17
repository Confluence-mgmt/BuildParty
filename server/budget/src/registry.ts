// One meter per party for the whole process, and the cost scope (T-32b).
//
// The party server configures the registry once with its database
// (`mountBudget`); the agents in server/agents reach a party's meter through
// `budgets.party(partyId)` and record spend without new wiring in the server:
//
// - every model call's SpendMeter (buddy, Director, Producer) calls
//   `recordSpend()`, which charges the cost scope the call runs in;
// - each agent runs its work inside `withCost({ partyId, agent, ... })`;
// - harness runs go through `meteredRunner()` (cost per task, from the
//   harness result) and `admitted()` (waits at 100%).
import { AsyncLocalStorage } from "node:async_hooks";
import { PartyBudget, type BoardLike, type MeterOptions, type PartyHooks } from "./meter.ts";
import { MemoryCostStore, type CostAgent, type CostStore } from "./store.ts";

/** Defaults for cost estimates [guess: T-08's live batches cost about $1 per harness task]. */
export const LIVE_TASK_USD = 1;
/** A job with an estimate at or over this asks the host first [guess]. */
export const BIG_JOB_USD = 2;
/** Or a job with this many harness tasks (a many-task sprint), when it costs anything [guess]. */
export const BIG_JOB_TASKS = 4;

export interface BudgetSettings {
  store?: CostStore;
  /** Cost of one harness task before the party has history; 0 (dry runs, fake models) never asks. */
  taskUsd?: number;
  bigJobUsd?: number;
  bigJobTasks?: number;
  now?: () => number;
}

class Budgets {
  private store: CostStore = new MemoryCostStore();
  private parties = new Map<string, PartyBudget>();
  settings: Required<Omit<BudgetSettings, "store" | "now">> & { now?: () => number } = { taskUsd: 0, bigJobUsd: BIG_JOB_USD, bigJobTasks: BIG_JOB_TASKS };

  /** The party server's database and defaults. A new store forgets the meters made on the old one. */
  configure(s: BudgetSettings): void {
    if (s.store && s.store !== this.store) {
      this.store = s.store;
      // Hooks belong to rooms that are still open: keep them on the new meters.
      const hooks = new Map([...this.parties].map(([id, p]) => [id, p.hooks]));
      this.parties.clear();
      for (const [id, h] of hooks) this.party(id).hooks = h;
    }
    const { store: _s, ...rest } = s;
    this.settings = { ...this.settings, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
  }

  party(partyId: string): PartyBudget {
    let p = this.parties.get(partyId);
    if (!p) {
      const self = this;
      const opts: MeterOptions = {
        get taskUsd() {
          return self.settings.taskUsd;
        },
        now: () => (self.settings.now ?? Date.now)(),
      };
      p = new PartyBudget(partyId, this.store, opts);
      this.parties.set(partyId, p);
    }
    return p;
  }

  /** The room's agents: the Board, buddy lines and the Budget status line. */
  attach(partyId: string, hooks: PartyHooks): void {
    const p = this.party(partyId);
    p.hooks = { ...p.hooks, ...hooks };
  }

  has(partyId: string): boolean {
    return this.parties.has(partyId);
  }

  /** Tests: a fresh in-memory registry. */
  reset(s: BudgetSettings = {}): void {
    this.parties.clear();
    this.store = s.store ?? new MemoryCostStore();
    this.settings = { taskUsd: s.taskUsd ?? 0, bigJobUsd: s.bigJobUsd ?? BIG_JOB_USD, bigJobTasks: s.bigJobTasks ?? BIG_JOB_TASKS, now: s.now };
  }

  /** Is a job of this many tasks at this estimate big enough to ask the host first? */
  isBig(usd: number, jobs: number): boolean {
    if (!(usd > 0)) return false;
    return usd >= this.settings.bigJobUsd || jobs >= this.settings.bigJobTasks;
  }
}

export const budgets = new Budgets();

/**
 * T-32c: spend with no party (a solo question flow, a publish safety check)
 * is still counted, on this bucket: `budgets.party(GLOBAL_PARTY)`.
 */
export const GLOBAL_PARTY = "_global";

/** Warnings about spend outside a cost scope: the first few, then one per 100 (logs stay readable). */
let unscopedWarnings = 0;
export let warnUnscoped: (msg: string) => void = (msg) => {
  unscopedWarnings++;
  if (unscopedWarnings <= 5 || unscopedWarnings % 100 === 0) console.warn(`[budget] ${msg}${unscopedWarnings > 5 ? ` (${unscopedWarnings} so far)` : ""}`);
};
/** Tests: catch the warnings. Returns the previous handler. */
export function setUnscopedWarning(fn: (msg: string) => void): (msg: string) => void {
  const prev = warnUnscoped;
  warnUnscoped = fn;
  return prev;
}

// ---------------------------------------------------------------- cost scope

export interface CostScope {
  partyId: string;
  agent: CostAgent;
  memberId?: string;
  laneId?: string;
  taskId?: string;
  what?: string;
  /** Set inside a metered harness run: the innermost one records the run's cost, once. */
  harness?: { recorded: boolean };
}

const scope = new AsyncLocalStorage<CostScope>();

export function currentCost(): CostScope | undefined {
  return scope.getStore();
}

/**
 * Runs fn with spend charged to this party and agent. Fields not given are
 * taken from the scope fn already runs in (a lane inside a party, say).
 */
export function withCost<T>(s: Partial<CostScope> & { agent: CostAgent }, fn: () => T): T {
  const parent = scope.getStore();
  // T-32c: no party (a solo flow, a publish check): still a scope, on the global bucket.
  const partyId = s.partyId ?? parent?.partyId ?? GLOBAL_PARTY;
  const { harness: _h, ...rest } = parent ?? {};
  return scope.run({ ...rest, ...s, partyId } as CostScope, fn);
}

/**
 * A model call's spend (every SpendMeter.add and `meterClient` call this):
 * charged to the current scope. Never dropped (T-32c): with no scope it goes
 * to the party's "unscoped" bucket when the caller names the party, else to
 * the global bucket (GLOBAL_PARTY), with a warning either way.
 */
export function recordSpend(usd: number, what?: string, fallback: { partyId?: string } = {}): void {
  if (!(usd > 0) || !Number.isFinite(usd)) return;
  const s = scope.getStore();
  if (!s) {
    const partyId = fallback.partyId ?? GLOBAL_PARTY;
    warnUnscoped(`$${usd.toFixed(4)}${what ? ` (${what.slice(0, 60)})` : ""} spent outside a cost scope; charged to ${partyId === GLOBAL_PARTY ? "the global bucket" : `party ${partyId}, unscoped`}`);
    budgets.party(partyId).record({ usd, agent: "unscoped", ...(what ? { what: what.slice(0, 120) } : {}) });
    return;
  }
  budgets.party(s.partyId).record({ usd, agent: s.agent, ...(s.memberId ? { memberId: s.memberId } : {}), ...(s.laneId ? { laneId: s.laneId } : {}), ...(s.taskId ? { taskId: s.taskId } : {}), ...((what ?? s.what) ? { what: (what ?? s.what)!.slice(0, 120) } : {}) });
}

/** The parts of a harness call and result the meter reads. */
export interface RunCall {
  laneId?: string;
  taskId?: string;
  task?: string;
  /** T-32c: the job's estimate, if the caller knows better than one harness task. */
  estimateUsd?: number;
}
export interface RunOut {
  cost?: { usd: number };
}

/**
 * A harness runner whose result's cost is stored for its task and lane.
 * Wrapping twice records once (the innermost wrapper that sees the result).
 */
export function meteredRunner<C extends RunCall, R extends RunOut>(run: (c: C) => Promise<R>, partyId?: string): (c: C) => Promise<R> {
  return (c) => {
    const parent = scope.getStore();
    // T-32c: a run outside any party is still counted, on the global bucket.
    const pid = partyId ?? parent?.partyId ?? GLOBAL_PARTY;
    const mine: CostScope = {
      ...(parent ?? {}),
      partyId: pid,
      agent: "studio",
      ...(c.laneId ? { laneId: c.laneId } : {}),
      ...(c.taskId ? { taskId: c.taskId } : {}),
      ...(c.task ? { what: c.task.slice(0, 120) } : {}),
      harness: { recorded: false },
    };
    return scope.run(mine, async () => {
      const r = await run(c);
      if (!mine.harness!.recorded) {
        mine.harness!.recorded = true;
        if (parent?.harness) parent.harness.recorded = true;
        const cost = Number(r?.cost?.usd ?? 0);
        if (cost > 0) budgets.party(pid).record({ usd: cost, agent: "studio", ...(c.laneId ? { laneId: c.laneId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), ...(c.task ? { what: c.task.slice(0, 120) } : {}) });
      } else if (parent?.harness) {
        parent.harness.recorded = true;
      }
      return r;
    });
  };
}

/**
 * A runner whose jobs start only when their estimate fits in what is left
 * of the party's budget (T-32c: estimate + spent + running estimates <=
 * budget); otherwise they wait in line until the host raises it.
 */
export function admitted<C extends RunCall, R>(run: (c: C) => Promise<R>, partyId: string, onWait?: (c: C) => void): (c: C) => Promise<R> {
  return async (c) => {
    const b = budgets.party(partyId);
    const job = { what: c.task ?? c.taskId ?? "a build job", ...(c.laneId ? { laneId: c.laneId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), ...(c.estimateUsd !== undefined ? { usd: c.estimateUsd } : {}) };
    if (b.wouldWait(job)) onWait?.(c);
    const release = await b.admit(job);
    try {
      return await run(c);
    } finally {
      release();
    }
  };
}

export type { BoardLike, PartyHooks };

/**
 * T-32c: a model object whose calls charge this party when they run outside
 * any cost scope (the T-16 sprint model, the playtest consent reader, ...).
 * Calls already inside a scope keep it (and its agent, lane and member).
 */
export function partyScoped<T extends object | undefined>(model: T, partyId: string, agent: CostAgent): T {
  if (!model) return model;
  return new Proxy(model as object, {
    get(target, key, receiver) {
      const v = Reflect.get(target, key, receiver);
      if (typeof v !== "function") return v;
      return function (this: unknown, ...args: unknown[]) {
        const call = () => (v as (...a: unknown[]) => unknown).apply(target, args);
        const cur = currentCost();
        return cur && cur.partyId !== GLOBAL_PARTY ? call() : withCost({ partyId, agent }, call);
      };
    },
  }) as T;
}
