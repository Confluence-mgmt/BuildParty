import { useCallback, useEffect, useId, useState } from "react";
import type { AuditEntry, ContentLevel, PartyLevelApi, Policy, QueueGame, SafetyApi } from "../net/safety";
import { HttpError } from "../net/safety";

const LEVELS: { id: ContentLevel; label: string }[] = [
  { id: "everyone", label: "Everyone" },
  { id: "teen", label: "Teen" },
  { id: "mature", label: "Mature" },
];

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** /admin (T-31): reported and hidden games, with hide, restore, unpublish and ban; the audit log below. Admin accounts only. */
export function AdminPage({ api }: { api: SafetyApi }) {
  const [queue, setQueue] = useState<{ threshold: number; games: QueueGame[] }>();
  const [audit, setAudit] = useState<{ entries: AuditEntry[]; intact: boolean }>();
  const [denied, setDenied] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [q, a] = await Promise.all([api.queue(), api.audit()]);
      setQueue(q);
      setAudit(a);
    } catch (e) {
      if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
        setDenied(e.status === 401 ? "Sign in with an admin account to see the moderation queue." : "This page is for admins only.");
      } else setError(errorText(e));
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (denied)
    return (
      <div className="page narrow">
        <h1>Moderation</h1>
        <p role="alert" className="notice">
          {denied} <a href="/account">Account</a>
        </p>
      </div>
    );
  if (!queue) return <div className="page narrow">{error ? <p role="alert" className="notice notice-error">{error}</p> : <p>Loading…</p>}</div>;

  return (
    <div className="page narrow admin">
      <h1>Moderation</h1>
      <p className="hint">Games that people reported, or that are hidden. {queue.threshold} different reporters hide a game until you look at it.</p>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      {queue.games.length === 0 ? (
        <p className="notice">Nothing to review.</p>
      ) : (
        <ul className="admin-queue">
          {queue.games.map((g) => (
            <li key={g.gameId} className="card admin-game" aria-label={g.title}>
              <div className="row">
                <strong>{g.title}</strong>
                <span className={`badge state-${g.state}`}>{g.state === "hidden" && g.autoHidden ? "hidden by reports" : g.state}</span>
              </div>
              <div className="hint">
                {g.reporters} reporter{g.reporters === 1 ? "" : "s"}
                {Object.entries(g.reasons).length > 0 && ` · ${Object.entries(g.reasons).map(([r, n]) => `${r} ×${n}`).join(", ")}`}
              </div>
              {g.reports.length > 0 && (
                <ul className="admin-reports">
                  {g.reports.map((r, i) => (
                    <li key={i}>
                      <em>{r.reason}</em>
                      {r.text && `: ${r.text}`}
                    </li>
                  ))}
                </ul>
              )}
              <div className="actions">
                {g.state !== "hidden" && (
                  <button type="button" className="secondary" disabled={busy} onClick={() => run(() => api.act(g.gameId, "hide"))}>
                    Hide
                  </button>
                )}
                {g.state !== "visible" && (
                  <button type="button" className="secondary" disabled={busy} onClick={() => run(() => api.act(g.gameId, "restore"))}>
                    Restore
                  </button>
                )}
                {g.state !== "unpublished" && (
                  <button type="button" className="danger" disabled={busy} onClick={() => run(() => api.act(g.gameId, "unpublish"))}>
                    Unpublish
                  </button>
                )}
                {g.ownerAccountIds
                  .filter((id) => !g.ownersBanned.includes(id))
                  .map((id) => (
                    <button key={id} type="button" className="danger" disabled={busy} onClick={() => run(() => api.ban(id, `from the queue: ${g.title}`))}>
                      Ban {id} from publishing
                    </button>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {audit && (
        <section className="section" aria-label="Audit log">
          <h2>Audit log</h2>
          {!audit.intact && (
            <p role="alert" className="notice notice-error">
              The audit log's chain is broken: an entry was changed outside the app.
            </p>
          )}
          <ul className="audit">
            {audit.entries.map((e) => (
              <li key={e.seq}>
                <time dateTime={new Date(e.at).toISOString()}>{new Date(e.at).toLocaleString()}</time> · {e.actor} · {e.action} {e.targetKind} {e.targetId}
                {e.note && ` · ${e.note}`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** A Report button for a published game (T-29 puts it on the game page). Needs a signed-in account. */
export function ReportButton({ api, gameId }: { api: SafetyApi; gameId: string }) {
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<Policy>();
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const textId = useId();

  useEffect(() => {
    if (open && !policy) api.policy().then(setPolicy, (e: unknown) => setError(errorText(e)));
  }, [open, policy, api]);

  if (done)
    return (
      <p role="status" className="notice">
        {done}
      </p>
    );
  if (!open)
    return (
      <button type="button" className="secondary report" onClick={() => setOpen(true)}>
        Report
      </button>
    );
  return (
    <form
      className="report-form card"
      aria-label="Report this game"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        api.report(gameId, reason, text).then(
          (r) => setDone(r.already ? "You already reported this game. Thanks, an admin will look." : "Thanks. An admin will look at it."),
          (err: unknown) => setError(err instanceof HttpError && err.status === 401 ? "Sign in to report a game." : errorText(err)),
        );
      }}
    >
      <fieldset>
        <legend>What's wrong?</legend>
        {(policy?.reasons ?? []).map((r) => (
          <label key={r.id} className="radio">
            <input type="radio" name="reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} /> {r.label}
          </label>
        ))}
      </fieldset>
      <label htmlFor={textId}>Tell us more (optional)</label>
      <textarea id={textId} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={!reason}>
          Send report
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The rules shown at publish time (T-29's publish form shows it). */
export function PolicyNotice({ api }: { api: SafetyApi }) {
  const [policy, setPolicy] = useState<Policy>();
  useEffect(() => {
    api.policy().then(setPolicy, () => undefined);
  }, [api]);
  if (!policy) return null;
  return (
    <section className="policy card" aria-label="Publishing rules">
      <h3>Before you publish</h3>
      <p>A quick check reads your game's text and pictures. Never allowed, at any level:</p>
      <ul>
        {policy.categories.map((c) => (
          <li key={c.id}>{c.label}</li>
        ))}
      </ul>
      <ul className="levels">
        {policy.levels.map((l) => (
          <li key={l.id}>
            <strong>{l.label}:</strong> {l.summary}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Host control on the party panel: the party's content level (buddies and art follow it). */
export function ContentLevelPicker({ api }: { api: PartyLevelApi }) {
  const [level, setLevel] = useState<ContentLevel>();
  const [error, setError] = useState<string>();
  const [off, setOff] = useState(false);
  const id = useId();
  useEffect(() => {
    // A server without /safety (the mock, an older server): no picker.
    api.get().then(setLevel, () => setOff(true));
  }, [api]);
  if (off) return null;
  return (
    <div className="content-level">
      <label htmlFor={id}>Content level</label>
      <select
        id={id}
        value={level ?? "everyone"}
        disabled={!level}
        onChange={(e) => {
          const next = e.target.value as ContentLevel;
          setError(undefined);
          api.set(next).then(setLevel, (err: unknown) => setError(errorText(err)));
        }}
      >
        {LEVELS.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
      <span className="hint"> Buddies and the art generator stay within it.</span>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
    </div>
  );
}
