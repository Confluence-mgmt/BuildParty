/**
 * T-32b: the host's budget meter. Shapes mirror server/budget (MeterView);
 * the routes are host-token only:
 *   GET  /parties/:id/budget              the meter
 *   POST /parties/:id/budget              {budgetUsd}: raise (or set) the budget
 *   POST /parties/:id/budget/asks/:askId  {yes}: answer a cost estimate
 */
import { partyServerUrl } from "../net/config";

export type BudgetLevel = "ok" | "warn" | "full";

export interface CostAsk {
  id: string;
  memberId: string;
  what: string;
  usd: number;
  jobs: number;
  at: number;
  held: boolean;
}

export interface BudgetMeterView {
  budgetUsd: number;
  spentUsd: number;
  remainingUsd: number;
  used: number;
  level: BudgetLevel;
  warnAt: number;
  perLane: { laneId: string; name: string; usd: number; tasks: number }[];
  perAgent: { agent: string; usd: number; label: string }[];
  waiting: { what: string; laneId?: string; taskId?: string; since: number }[];
  asks: CostAsk[];
  taskUsd: number;
}

export interface BudgetApi {
  get(): Promise<BudgetMeterView>;
  raise(budgetUsd: number): Promise<BudgetMeterView>;
  answer(askId: string, yes: boolean): Promise<BudgetMeterView>;
}

export const usd = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;

/** What the meter says in one line. */
export function budgetHeadline(m: BudgetMeterView): string {
  if (m.budgetUsd <= 0 && m.spentUsd <= 0) return "No budget set yet. Free (dry) builds run; anything that costs money waits until you set one.";
  const pct = Math.round(m.used * 100);
  if (m.level === "full") return `Budget used up: ${usd(m.spentUsd)} of ${usd(m.budgetUsd)}. New jobs wait until you raise it.`;
  if (m.level === "warn") return `${pct}% used: ${usd(m.spentUsd)} of ${usd(m.budgetUsd)}, ${usd(m.remainingUsd)} left.`;
  return `${usd(m.spentUsd)} of ${usd(m.budgetUsd)} spent, ${usd(m.remainingUsd)} left.`;
}

/** A suggested next budget: enough for what is waiting plus some room, rounded up to $5. */
export function suggestedRaise(m: BudgetMeterView): number {
  const need = m.spentUsd + Math.max(m.taskUsd * Math.max(m.waiting.length, 1) * 2, m.budgetUsd * 0.5, 5);
  return Math.min(10_000, Math.ceil(need / 5) * 5);
}

export function httpBudgetApi(partyId: string, hostToken: string, base = partyServerUrl()): BudgetApi {
  const url = `${base}/parties/${encodeURIComponent(partyId)}/budget`;
  const call = async (path: string, init?: { body: unknown }): Promise<BudgetMeterView> => {
    const res = await fetch(url + path, {
      method: init ? "POST" : "GET",
      headers: { authorization: `Bearer ${hostToken}`, ...(init ? { "content-type": "application/json" } : {}) },
      ...(init ? { body: JSON.stringify(init.body) } : {}),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(j.error ?? `${res.status} ${res.statusText}`);
    }
    return (await res.json()) as BudgetMeterView;
  };
  return {
    get: () => call(""),
    raise: (budgetUsd) => call("", { body: { budgetUsd } }),
    answer: (askId, yes) => call(`/asks/${encodeURIComponent(askId)}`, { body: { yes } }),
  };
}
