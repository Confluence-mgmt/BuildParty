import { useId, useState } from "react";
import type { BudgetApi, BudgetMeterView } from "../lib/budget";

/**
 * Admin only (T-48): the party's meter in dollars, for Mike. Hosts and
 * players never see this; the strings check (tools/strings) skips this file
 * as an admin path. Shown inside the Party tab's usage meter when the signed-in
 * account is an admin (ADMIN_ACCOUNT_IDS).
 */
export const usd = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;

/** A suggested next budget: enough for what is waiting plus some room, rounded up to $5. */
export function suggestedRaise(m: BudgetMeterView): number {
  const need = m.spentUsd + Math.max(m.taskUsd * Math.max(m.waiting.length, 1) * 2, m.budgetUsd * 0.5, 5);
  return Math.min(10_000, Math.ceil(need / 5) * 5);
}

/** The admin's one line: spent of budget. */
export function adminHeadline(m: BudgetMeterView): string {
  if (m.budgetUsd <= 0 && m.spentUsd <= 0) return "No budget set: free (dry) builds run; metered jobs wait until one is set.";
  return `${usd(m.spentUsd)} of ${usd(m.budgetUsd)} spent, ${usd(m.remainingUsd)} left (${Math.round(m.used * 100)}%).`;
}

export function UsageAdmin({
  m,
  api,
  busy,
  act,
  onError,
}: {
  m: BudgetMeterView;
  api: BudgetApi;
  busy: boolean;
  act: (fn: () => Promise<BudgetMeterView>) => Promise<void>;
  onError: (e: string) => void;
}) {
  const id = useId();
  const [raiseTo, setRaiseTo] = useState("");
  const suggested = suggestedRaise(m);
  return (
    <details className="usage-admin" aria-label="Admin: dollars">
      <summary>Admin: dollars</summary>
      <p className="usage-admin-headline">{adminHeadline(m)}</p>
      {m.asks.length > 0 && (
        <ul className="usage-rows" aria-label="Estimates waiting">
          {m.asks.map((a) => (
            <li key={a.id}>
              <span>{a.what}</span>
              <span>
                about {usd(a.usd)} ({a.jobs} job{a.jobs === 1 ? "" : "s"})
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3>Per lane</h3>
      {m.perLane.length === 0 ? (
        <p className="empty">No lane has spent anything yet.</p>
      ) : (
        <ul className="usage-rows" aria-label="Spent per lane">
          {m.perLane.map((l) => (
            <li key={l.laneId}>
              <span>{l.name}</span>
              <span>
                {usd(l.usd)} · {l.tasks} task{l.tasks === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3>Per agent</h3>
      {m.perAgent.length === 0 ? (
        <p className="empty">No agent has spent anything yet.</p>
      ) : (
        <ul className="usage-rows" aria-label="Spent per agent">
          {m.perAgent.map((a) => (
            <li key={a.agent}>
              <span>{a.label}</span>
              <span>{usd(a.usd)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="row usage-raise">
        <button type="button" disabled={busy} onClick={() => void act(() => api.raise(suggested))}>
          Raise to {usd(suggested)}
        </button>
      </div>
      <form
        className="row usage-set"
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(raiseTo);
          if (!Number.isFinite(n) || n < 0) return onError("Type a dollar amount.");
          void act(() => api.raise(n)).then(() => setRaiseTo(""));
        }}
      >
        <label htmlFor={`${id}-set`}>New budget ($)</label>
        <input id={`${id}-set`} inputMode="decimal" value={raiseTo} placeholder={String(suggested)} onChange={(e) => setRaiseTo(e.target.value)} />
        <button type="submit" className="secondary" disabled={busy || !raiseTo.trim()}>
          Set
        </button>
      </form>
    </details>
  );
}
