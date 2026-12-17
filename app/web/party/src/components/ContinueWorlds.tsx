import { useEffect, useId, useState } from "react";
import type { WorldSave, WorldsApi, WorldSummary } from "../net/worlds";

/** "x minutes ago" for the last-played line. */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

const REASON: Record<string, string> = {
  autosave: "autosave",
  "last-leave": "everyone left",
  stop: "server stopped",
  request: "saved",
  manual: "saved",
  restore: "restored",
};

/**
 * "Continue a world" (T-24): the party's games, last played first, each with
 * its last screenshot, and a button to start the game server on the latest
 * save. The host can open the backups (last 10 saves) and restore one.
 * Hidden until the party has played a game.
 */
export function ContinueWorlds({ api, isHost }: { api: WorldsApi; isHost: boolean }) {
  const id = useId();
  const [worlds, setWorlds] = useState<WorldSummary[]>([]);
  useEffect(() => {
    let live = true;
    api.list().then(
      (w) => live && setWorlds(w),
      () => live && setWorlds([]),
    );
    return () => {
      live = false;
    };
  }, [api]);
  if (worlds.length === 0) return null;
  return (
    <section aria-labelledby={id} className="section worlds">
      <h2 id={id}>Continue a world</h2>
      <ul className="world-list">
        {worlds.map((w) => (
          <World key={w.worldId} world={w} api={api} isHost={isHost} />
        ))}
      </ul>
    </section>
  );
}

function World({ world, api, isHost }: { world: WorldSummary; api: WorldsApi; isHost: boolean }) {
  const id = useId();
  const [thumb, setThumb] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState("");
  const [backups, setBackups] = useState<WorldSave[] | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let url: string | undefined;
    if (world.hasThumbnail) {
      api.thumbnail(world.worldId).then(
        (u) => {
          url = u;
          if (live) setThumb(u);
          else if (u?.startsWith("blob:")) URL.revokeObjectURL(u);
        },
        () => undefined,
      );
    }
    return () => {
      live = false;
      if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    };
  }, [api, world.worldId, world.hasThumbnail]);

  const start = async () => {
    setStatus("Starting the world…");
    try {
      const r = await api.continueWorld(world.worldId);
      setStatus(r.status ? `World ${r.status}` : "World starting");
    } catch (e) {
      setStatus(`Could not start the world: ${(e as Error).message}`);
    }
  };
  const openBackups = async () => {
    try {
      setBackups((await api.saves(world.worldId)).saves);
    } catch (e) {
      setStatus(`Could not load backups: ${(e as Error).message}`);
    }
  };
  const restore = async (s: WorldSave) => {
    try {
      const r = await api.restore(world.worldId, s.saveId);
      setStatus(r.restarted ? "Restored. The world restarts on that save." : "Restored. Continue to play it.");
      setBackups((await api.saves(world.worldId)).saves);
    } catch (e) {
      setStatus(`Could not restore: ${(e as Error).message}`);
    }
  };

  return (
    <li className="world" aria-labelledby={id}>
      {thumb ? <img className="thumb" src={thumb} alt="" /> : <span className="thumb empty" aria-hidden="true">{world.gameSlug.slice(0, 1).toUpperCase()}</span>}
      <div className="info">
        <strong id={id}>{world.gameSlug}</strong>
        <small>
          Last played {ago(world.lastPlayedAt)}
          {world.latest ? ` · version ${world.latest.gameVersion || "unknown"}` : " · no save yet"}
        </small>
        {world.notice && <p className="hint">{world.notice}</p>}
        <div className="row">
          <button type="button" onClick={() => void start()}>
            Continue
          </button>
          {isHost && world.saves > 0 && (
            <button type="button" className="secondary" onClick={() => void openBackups()}>
              Backups
            </button>
          )}
        </div>
        {status && <p role="status">{status}</p>}
        {backups && (
          <ol className="backups" aria-label={`Backups of ${world.gameSlug}`}>
            {backups.map((s, i) => (
              <li key={s.saveId}>
                <span>
                  {new Date(s.savedAt).toLocaleString()} · {REASON[s.reason] ?? s.reason} · version {s.gameVersion || "unknown"}
                </span>
                {i > 0 && (
                  <button type="button" className="link" onClick={() => void restore(s)}>
                    Restore
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </li>
  );
}
