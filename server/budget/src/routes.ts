// HTTP for the host's budget meter (T-32b), on the party server:
//
// - GET  /parties/:id/budget                 host token: the meter (spent, left, per lane, per agent, waiting jobs, estimates)
// - POST /parties/:id/budget                 host token, {budgetUsd}: set a new budget; waiting jobs start when it is above what was spent
// - POST /parties/:id/budget/asks/:askId     host token, {yes}: answer a cost estimate (yes starts the job, no keeps it waiting)
//
// Typed structurally (an Express app, the party store) so this package has no
// dependencies; server/app registers it with one line (`mountBudget`).
import { budgets, LIVE_TASK_USD } from "./registry.ts";
import { SqliteCostStore, type SqliteLike } from "./store.ts";

interface Req {
  params: Record<string, string | undefined>;
  body?: unknown;
  get(name: string): string | undefined;
}
interface Res {
  status(code: number): Res;
  json(body: unknown): unknown;
  set?(field: string, value: string): unknown;
}
type Handler = (req: Req, res: Res) => unknown;

export interface BudgetApp {
  get(path: string, h: Handler): unknown;
  post(path: string, h: Handler): unknown;
}

export interface BudgetDeps {
  /** The party store: token checks and the SQLite handle the costs live in. */
  store: { hasParty(partyId: string): boolean; isHostToken(partyId: string, token: string): boolean; sqlite?: unknown };
  /** Loads a party's room (and so its agents, which attach the meter's hooks). */
  ensureRoom?: (partyId: string) => Promise<unknown>;
  /** BUILDPARTY_MODELS: live parties estimate a harness task at LIVE_TASK_USD; fake and none cost nothing. */
  models?: "live" | "fake" | "none";
}

const bearer = (req: Req) => {
  const h = req.get("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
};

/** Mounts the budget routes and points the registry at the party database. */
export function mountBudget(app: BudgetApp, deps: BudgetDeps): void {
  const sqlite = deps.store.sqlite as SqliteLike | undefined;
  budgets.configure({
    ...(sqlite ? { store: new SqliteCostStore(sqlite) } : {}),
    taskUsd: deps.models === "live" ? LIVE_TASK_USD : 0,
  });

  const hostOnly = async (req: Req, res: Res): Promise<string | undefined> => {
    const partyId = String(req.params.id ?? "");
    if (!deps.store.hasParty(partyId)) {
      res.status(404).json({ error: "no such party" });
      return undefined;
    }
    if (!deps.store.isHostToken(partyId, bearer(req))) {
      res.status(403).json({ error: "host token required" });
      return undefined;
    }
    await deps.ensureRoom?.(partyId);
    return partyId;
  };

  app.get("/parties/:id/budget", async (req, res) => {
    const partyId = await hostOnly(req, res);
    if (!partyId) return;
    res.set?.("cache-control", "no-store");
    res.json(budgets.party(partyId).view());
  });

  app.post("/parties/:id/budget", async (req, res) => {
    const partyId = await hostOnly(req, res);
    if (!partyId) return;
    const body = (req.body ?? {}) as { budgetUsd?: unknown };
    const n = typeof body.budgetUsd === "number" ? body.budgetUsd : NaN;
    const r = budgets.party(partyId).raise(n);
    if (!r.ok) return void res.status(400).json({ error: r.error });
    res.json({ ...budgets.party(partyId).view(), started: r.started });
  });

  app.post("/parties/:id/budget/asks/:askId", async (req, res) => {
    const partyId = await hostOnly(req, res);
    if (!partyId) return;
    const body = (req.body ?? {}) as { yes?: unknown };
    if (typeof body.yes !== "boolean") return void res.status(400).json({ error: "send {\"yes\": true} or {\"yes\": false}" });
    const b = budgets.party(partyId);
    const hostId = b.hooks.board?.().party.hostId ?? b.view().asks.find((a) => a.id === req.params.askId)?.memberId ?? "";
    const r = b.answer(String(req.params.askId ?? ""), hostId, body.yes);
    if (!r.ok) return void res.status(404).json({ error: r.error });
    res.json(b.view());
  });
}
