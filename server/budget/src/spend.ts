// T-32c: one way for a model client to put its spend on the meter. Agents
// with their own SpendMeter (buddy, Director, Producer, call-outs, sprint,
// consent) already call recordSpend from it; clients without one (T-06's
// question flow, the publish safety check) wrap their SDK client here.
import { recordSpend } from "./registry.ts";

/** USD per million tokens (first-party API list prices, as in the agents' own tables, checked 2026-12-17). */
export const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

export interface Usage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** A call's cost; an unknown model is priced as Opus (the most expensive) so it is never under-counted. */
export function costOf(model: string, u: Usage | null | undefined): number {
  if (!u) return 0;
  const p = PRICES[model] ?? PRICES["claude-opus-5-5"];
  const input = (u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
  return (input * p.input + (u.output_tokens ?? 0) * p.output) / 1_000_000;
}

const METERED = Symbol.for("buildparty.budget.metered");

/** Was this client made by meterClient (so wrapping it again would count twice)? */
export function isMetered(client: unknown): boolean {
  return !!client && typeof client === "object" && (client as Record<symbol, unknown>)[METERED] === true;
}

type Call = (body: { model: string } & Record<string, unknown>, ...rest: unknown[]) => Promise<{ usage?: Usage | null }>;

/**
 * Wraps an SDK messages client (`parse` and/or `create`) so every call's
 * usage goes to recordSpend: the cost scope it runs in, or the unscoped
 * buckets. `what` names the caller on the meter ("question flow").
 */
export function meterClient<T extends object>(client: T, what?: string): T {
  if (isMetered(client)) return client;
  const out: Record<string | symbol, unknown> = { [METERED]: true };
  for (const name of ["parse", "create"] as const) {
    const fn = (client as Record<string, unknown>)[name];
    if (typeof fn !== "function") continue;
    const call: Call = async (body, ...rest) => {
      const res = await (fn as Call).call(client, body, ...rest);
      recordSpend(costOf(String(body.model), res?.usage), what);
      return res;
    };
    out[name] = call;
  }
  return out as T;
}
