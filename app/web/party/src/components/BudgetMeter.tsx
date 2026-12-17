import { useCallback, useEffect, useId, useState } from "react";
import { budgetHeadline, suggestedRaise, usd, type BudgetApi, type BudgetMeterView } from "../lib/budget";

const POLL_MS = 4000;

/**
 * T-32b: the host's live budget meter (spent, left, per lane, per agent),
 * cost estimates waiting for a yes, and "raise the budget" when it runs out.
 * Host only: the routes need the host token.
 */
export function BudgetMeter({ api, pollMs = POLL_MS }: { api: BudgetApi; pollMs?: number }) {
  const id = useId();
  const [m, setM] = useState<BudgetMeterView>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [raiseTo, setRaiseTo] = useState("");

  const load = useCallback(() => {
    api.get().then(
      (v) => {
        setM(v);
        setError(undefined);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, [api]);

  useEffect(() => {
    load();
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [load, pollMs]);

  const act = async (fn: () => Promise<BudgetMeterView>) => {
    setBusy(true);
    try {
      setM(await fn());
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!m) {
    return (
      <section aria-labelledby={id} className="section budget">
        <h2 id={id}>Budget</h2>
        <p className="empty">{error ? `Could not load the budget: ${error}` : "Loading the budget…"}</p>
      </section>
    );
  }

  const pct = Math.min(100, Math.round(m.used * 100));
  const suggested = suggestedRaise(m);
  const asks = m.asks;
  return (
    <section aria-labelledby={id} className={`section budget budget-${m.level}`}>
      <h2 id={id}>Budget</h2>
      <p className="budget-headline" role={m.level === "ok" ? undefined : "alert"}>
        {budgetHeadline(m)}
      </p>
      <span className="bar budget-bar" role="meter" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}% used`}>
        <span style={{ width: `${pct}%` }} />
        <span className="warn-mark" style={{ left: `${Math.round(m.warnAt * 100)}%` }} aria-hidden="true" />
      </span>

      {asks.length > 0 && (
        <ul className="budget-asks" aria-label="Waiting for your yes">
          {asks.map((a) => (
            <li key={a.id} className="budget-ask" aria-label={a.what}>
              <p>
                <strong>{a.what}</strong> costs about <strong>{usd(a.usd)}</strong>
                {a.jobs > 1 ? ` (${a.jobs} jobs)` : ""}. {a.held ? "On hold." : "Start it?"}
              </p>
              <div className="row">
                <button type="button" disabled={busy} onClick={() => void act(() => api.answer(a.id, true))}>
                  Yes, start it
                </button>
                {!a.held && (
                  <button type="button" className="secondary" disabled={busy} onClick={() => void act(() => api.answer(a.id, false))}>
                    Not now
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {m.waiting.length > 0 && (
        <div className="budget-waiting">
          <p>
            {m.waiting.length} job{m.waiting.length === 1 ? "" : "s"} waiting for budget:
          </p>
          <ul>
            {m.waiting.slice(0, 5).map((w, i) => (
              <li key={`${w.taskId ?? w.what}-${i}`}>{w.what}</li>
            ))}
          </ul>
        </div>
      )}

      {(m.level !== "ok" || m.budgetUsd <= 0) && (
        <div className="row budget-raise">
          <button type="button" disabled={busy} onClick={() => void act(() => api.raise(suggested))}>
            Raise to {usd(suggested)}
          </button>
        </div>
      )}

      <details className="budget-details">
        <summary>Where it went</summary>
        <h3>Per lane</h3>
        {m.perLane.length === 0 ? (
          <p className="empty">No lane has spent anything yet.</p>
        ) : (
          <ul className="budget-rows" aria-label="Spent per lane">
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
          <ul className="budget-rows" aria-label="Spent per agent">
            {m.perAgent.map((a) => (
              <li key={a.agent}>
                <span>{a.label}</span>
                <span>{usd(a.usd)}</span>
              </li>
            ))}
          </ul>
        )}
        <form
          className="row budget-set"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(raiseTo);
            if (!Number.isFinite(n) || n < 0) return setError("Type a dollar amount.");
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
      {error && (
        <p className="notice notice-warn" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
