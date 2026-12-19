import { useCallback, useEffect, useState } from "react";
import type { Health, HealthApi } from "../net/health";
import { HttpError } from "../net/safety";
import "./home/home.css";

/** 1.5 GB, 820 MB, 12 KB. */
export function bytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

/** 3d 4h, 2h 5m, 4m 10s. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

const secs = (v: number | null) => (v === null ? "none yet" : v < 1 ? `${Math.round(v * 1000)} ms` : `${v} s`);
const usd = (v: number) => `$${v.toFixed(2)}`;

function Tile({ label, value, hint, warn }: { label: string; value: string; hint?: string; warn?: boolean }) {
  return (
    <div className={`card health-tile${warn ? " health-warn" : ""}`} role="group" aria-label={label}>
      <div className="health-label">{label}</div>
      <div className="health-value">{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/**
 * /admin/health (T-39): uptime, the key metrics, recent errors and disk use.
 * Admin accounts only; refreshes every 15 s. Full metrics at /metrics.
 */
export function HealthPage({ api, refreshMs = 15_000 }: { api: HealthApi; refreshMs?: number }) {
  const [h, setH] = useState<Health>();
  const [denied, setDenied] = useState<string>();
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setH(await api.health());
      setError(undefined);
    } catch (e) {
      if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
        setDenied(e.status === 401 ? "Sign in with an admin account to see server health." : "This page is for admins only.");
      } else setError(e instanceof Error ? e.message : String(e));
    }
  }, [api]);
  useEffect(() => {
    void load();
    if (!refreshMs) return;
    const t = setInterval(() => void load(), refreshMs);
    return () => clearInterval(t);
  }, [load, refreshMs]);

  if (denied)
    return (
      <div className="page narrow">
        <h1>Server health</h1>
        <p role="alert" className="notice">
          {denied} <a href="/account">Account</a>
        </p>
      </div>
    );
  if (!h) return <div className="page narrow">{error ? <p role="alert" className="notice notice-error">{error}</p> : <p>Loading…</p>}</div>;

  const m = h.metrics;
  const gates = Object.values(m.gateFailures).reduce((t, v) => t + v, 0);
  const vol = h.disk.volume;
  return (
    <div className="page health">
      <h1>Server health</h1>
      <p className="hint">
        Up {duration(h.uptimeSeconds)} · {h.version ?? "dev build"} · Node {h.node} · errors go to {h.errorsTo === "sentry" ? "Sentry and the logs" : "the logs only (no SENTRY_DSN)"} · <a href="/admin">Moderation</a>
      </p>
      {error && (
        <p role="alert" className="notice notice-error">
          Refresh failed: {error}
        </p>
      )}

      {h.workers?.paused && (
        <p role="alert" className="notice notice-error" data-testid="workers-paused">
          AI building is paused: {h.workers.reason}. Set ANTHROPIC_API_KEY to resume; parties keep their plans and tasks.
        </p>
      )}

      <h2>Now</h2>
      <div className="health-grid">
        <Tile label="Active parties" value={String(m.parties.active)} hint={`${m.parties.loaded} loaded, ${m.parties.stored} saved`} />
        <Tile label="Players connected" value={String(m.players)} hint={`${m.members} members in loaded parties`} />
        <Tile label="Game servers running" value={String(m.gameServers.running)} hint={m.gameServers.byStatus.crashed ? `${m.gameServers.byStatus.crashed} crashed` : undefined} warn={!!m.gameServers.byStatus.crashed} />
        <Tile label="Spend, last hour" value={usd(m.spend.lastHourUsd)} hint={`${usd(m.spend.totalUsd)} in total`} />
      </div>

      <h2>Building</h2>
      <div className="health-grid">
        {h.workers && <Tile label="Workers" value={h.workers.paused ? "paused" : h.workers.mode} hint={h.workers.reason} warn={h.workers.paused} />}
        <Tile label="Tasks in progress" value={String((m.tasks.doing ?? 0) + (m.tasks.review ?? 0))} hint={`${m.tasks.todo ?? 0} waiting, ${m.tasks.done ?? 0} done, ${m.tasks.failed ?? 0} failed`} />
        <Tile label="Gate failures" value={String(gates)} hint={`build ${m.gateFailures.build ?? 0}, playtest ${m.gateFailures.playtest ?? 0}, reviewer ${m.gateFailures.reviewer ?? 0}`} />
        <Tile label="Hot reloads" value={String(m.reloads.ok)} hint={`${m.reloads.failed} failed · median ${secs(m.reloads.p50Seconds)}, p95 ${secs(m.reloads.p95Seconds)}`} warn={m.reloads.failed > 0} />
        <Tile label="HTTP errors (5xx)" value={String(m.http.errors)} hint={`of ${m.http.requests} requests · p95 ${secs(m.http.p95Seconds)}`} warn={m.http.errors > 0} />
      </div>

      <h2>Disk</h2>
      {vol ? (
        <div className="card health-disk" role="group" aria-label="Data volume">
          <div className="row">
            <strong>Data volume</strong>
            <span>
              {bytes(vol.usedBytes)} of {bytes(vol.totalBytes)} used, {bytes(vol.freeBytes)} free
            </span>
          </div>
          <div className={`health-bar${vol.usedRatio >= 0.85 ? " health-warn" : ""}`} role="meter" aria-label="Data volume used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(vol.usedRatio * 100)}>
            <span style={{ width: `${Math.min(100, Math.round(vol.usedRatio * 100))}%` }} />
          </div>
        </div>
      ) : (
        <p className="notice">The data volume could not be read.</p>
      )}
      <table className="health-table">
        <thead>
          <tr>
            <th>What</th>
            <th>Size</th>
            <th>Files</th>
          </tr>
        </thead>
        <tbody>
          {h.disk.folders.map((f) => (
            <tr key={f.name} title={f.path}>
              <td>{f.name}</td>
              <td>{f.missing ? "none yet" : `${bytes(f.bytes)}${f.partial ? "+" : ""}`}</td>
              <td>{f.missing ? "" : `${f.files}${f.partial ? "+" : ""}`}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Recent errors</h2>
      {h.recentErrors.length === 0 ? (
        <p className="notice">No errors since the server started.</p>
      ) : (
        <ul className="health-errors">
          {h.recentErrors.map((e, i) => (
            <li key={`${e.at}-${i}`} className="card">
              <div className="row">
                <strong>
                  {e.name}: {e.message}
                </strong>
                <time dateTime={new Date(e.at).toISOString()}>{new Date(e.at).toLocaleString()}</time>
              </div>
              <div className="hint">
                {e.source}
                {e.route ? ` · ${e.route}` : ""}
                {e.partyId ? ` · party ${e.partyId}` : ""}
                {e.reqId ? ` · request ${e.reqId}` : ""}
                {e.eventId ? ` · Sentry ${e.eventId.slice(0, 8)}` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">Memory {bytes(m.process.rssBytes)} · event loop p99 {m.process.eventLoopP99Ms === null ? "n/a" : `${m.process.eventLoopP99Ms} ms`} · Prometheus metrics at /metrics</p>
    </div>
  );
}
