import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { Device, DevicesApi } from "../net/account";

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return "just now";
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/**
 * /account/devices (T-32a): every browser or phone signed in to this
 * account's parties, newest first, and a Sign out per device. Signing a device
 * out revokes its party tokens and drops its live connections.
 */
export function DevicesPage({ api }: { api: DevicesApi }) {
  const [devices, setDevices] = useState<Device[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const reload = useCallback(() => {
    api.list().then(setDevices, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [api]);
  useEffect(reload, [reload]);

  if (error && /sign in/i.test(error))
    return (
      <div className="page narrow">
        <h1>My devices</h1>
        <p className="lead">Sign in to see the devices that hold your parties.</p>
        <Link className="button" to="/account">
          Sign in
        </Link>
      </div>
    );

  return (
    <div className="page narrow my-devices">
      <h1>My devices</h1>
      <p className="hint">Each browser or phone where you continued a party. Sign out one you lost or no longer use.</p>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      {!devices && !error && <p>Loading…</p>}
      {devices?.length === 0 && <p className="lead">No devices hold your parties yet.</p>}
      <ul className="game-list">
        {devices?.map((d) => (
          <li key={d.id} className="card game-row" aria-label={d.label}>
            <div>
              <strong>{d.label}</strong>
              {d.current && <span className="hint"> · this device</span>}
              {d.active && <span className="hint"> · online now</span>}
              <div className="hint">
                {d.games.map((g) => g.title).join(", ")} · last used <time dateTime={new Date(d.lastUsedAt).toISOString()}>{ago(d.lastUsedAt)}</time>
              </div>
            </div>
            <button
              type="button"
              className="secondary"
              disabled={busy === d.id}
              onClick={async () => {
                setBusy(d.id);
                setError(undefined);
                try {
                  await api.revoke(d.id);
                  reload();
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(undefined);
                }
              }}
            >
              Sign out
            </button>
          </li>
        ))}
      </ul>
      <p>
        <Link to="/account">Account</Link> · <Link to="/me/games">My games</Link>
      </p>
    </div>
  );
}
