/**
 * T-32b: the host's meter. Shapes mirror server/budget (MeterView). T-48:
 * hosts see it as usage ("Building this month", lib/usage.ts); the dollar
 * fields are read only by the admin view (components/UsageAdmin.tsx).
 * The fields keep their internal names;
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
