import type { BudgetCaps, Usage, WorkerCaps } from "./types.ts";

export const DEFAULT_CAPS: BudgetCaps = {
  taskUsd: 5,
  // T-54b: 5 rounds (repairs included) of up to 60 turns; the spend caps still bind first.
  taskTurns: 300,
  workerUsd: 1.5,
  // T-54b (research R2): 40 to 60, room for check, run_demo and a look at the frames.
  workerTurns: 60,
};

/**
 * Per-task spend and turn tracker. Every role reports its usage here; the
 * harness stops starting new work once the task cap is reached, and each
 * worker is handed caps no larger than what is left.
 */
export class Budget {
  readonly caps: BudgetCaps;
  private usd = 0;
  private turnCount = 0;
  readonly byRole: Record<string, Usage> = {};

  constructor(caps: Partial<BudgetCaps> = {}) {
    this.caps = { ...DEFAULT_CAPS, ...caps };
    for (const [k, v] of Object.entries(this.caps)) {
      if (!(typeof v === "number" && v > 0)) throw new Error(`budget cap ${k} must be > 0, got ${v}`);
    }
  }

  add(role: string, usage: Usage): void {
    const cost = Math.max(0, usage.costUsd || 0);
    const turns = Math.max(0, usage.turns || 0);
    this.usd += cost;
    this.turnCount += turns;
    const r = (this.byRole[role] ??= { costUsd: 0, turns: 0 });
    r.costUsd += cost;
    r.turns += turns;
  }

  get spentUsd(): number {
    return round(this.usd);
  }

  get turns(): number {
    return this.turnCount;
  }

  exhausted(): boolean {
    return this.usd >= this.caps.taskUsd || this.turnCount >= this.caps.taskTurns;
  }

  /** Caps for the next worker: the per-worker cap, or what is left, whichever is lower. */
  workerCaps(): WorkerCaps {
    return {
      maxTurns: Math.max(0, Math.min(this.caps.workerTurns, this.caps.taskTurns - this.turnCount)),
      maxUsd: round(Math.max(0, Math.min(this.caps.workerUsd, this.caps.taskUsd - this.usd))),
    };
  }
}

/** Did a worker run past the caps it was given? Returns which cap, or undefined. */
export function overCaps(usage: Usage, caps: WorkerCaps): "max_turns" | "max_budget" | undefined {
  if (usage.turns > caps.maxTurns) return "max_turns";
  if (usage.costUsd > caps.maxUsd + 1e-9) return "max_budget";
  return undefined;
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
