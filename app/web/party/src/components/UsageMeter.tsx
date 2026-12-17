import { useCallback, useEffect, useId, useState } from "react";
import type { BudgetApi, BudgetMeterView } from "../lib/budget";
import { shareOf, UPGRADE_URL, usageHeadline, usedPct } from "../lib/usage";
import { UsageAdmin } from "./UsageAdmin";

const POLL_MS = 4000;

/**
 * T-48 (was T-32b's budget meter): "Building this month" in the host's Party
 * tab. A calm bar with a percentage, a soft note near the allowance, a pause
 * line at it, and big jobs waiting for the host's go-ahead. Never money: the
 * dollar view is for admin accounts only (UsageAdmin).
 */
export function UsageMeter({ api, admin = false, pollMs = POLL_MS, now = Date.now }: { api: BudgetApi; admin?: boolean; pollMs?: number; now?: () => number }) {
  const id = useId();
  const [m, setM] = useState<BudgetMeterView>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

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
      <section aria-labelledby={id} className="section usage">
        <h2 id={id}>Building this month</h2>
        <p className="empty">{error ? "Couldn't load your usage right now. It will try again in a moment." : "Loading your usage…"}</p>
      </section>
    );
  }

  const pct = usedPct(m);
  return (
    <section aria-labelledby={id} className={`section usage usage-${m.level}`}>
      <h2 id={id}>Building this month</h2>
      <span className="bar usage-bar" role="meter" aria-label="Building this month" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}% used`}>
        <span style={{ width: `${pct}%` }} />
      </span>
      <p className="usage-pct" aria-hidden="true">
        {pct}%
      </p>
      <p className="usage-headline" role={m.level === "ok" ? undefined : "status"}>
        {usageHeadline(m, now())}
      </p>
      {m.level === "full" && (
        <p className="usage-upgrade">
          <a href={UPGRADE_URL}>Upgrade your plan</a> <span className="hint">(plans are coming soon)</span>
        </p>
      )}

      {m.asks.length > 0 && (
        <ul className="usage-asks" aria-label="Waiting for your go-ahead">
          {m.asks.map((a) => (
            <li key={a.id} className="usage-ask" aria-label={a.what}>
              <p>
                <strong>{a.what}</strong>: this is a big one, it'll take a while. {a.held ? "On hold." : "Go ahead?"}
              </p>
              <div className="row">
                <button type="button" disabled={busy} onClick={() => void act(() => api.answer(a.id, true))}>
                  Yes, go ahead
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
        <div className="usage-waiting">
          <p>
            {m.waiting.length} job{m.waiting.length === 1 ? "" : "s"} paused until building resumes:
          </p>
          <ul>
            {m.waiting.slice(0, 5).map((w, i) => (
              <li key={`${w.taskId ?? w.what}-${i}`}>{w.what}</li>
            ))}
          </ul>
        </div>
      )}

      {m.perLane.length > 0 && (
        <details className="usage-details">
          <summary>What used it</summary>
          <ul className="usage-rows" aria-label="Usage per lane">
            {m.perLane.map((l) => (
              <li key={l.laneId}>
                <span>{l.name}</span>
                <span>
                  {shareOf(l.usd, m)}% · {l.tasks} task{l.tasks === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {admin && <UsageAdmin m={m} busy={busy} act={act} api={api} onError={setError} />}
      {error && (
        <p className="notice notice-warn" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
