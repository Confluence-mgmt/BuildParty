/** Runtime settings, all from the environment (T-17's image sets these). */
export interface Config {
  port: number;
  host: string;
  /** SQLite file; parent folders are created. ":memory:" for tests. */
  databasePath: string;
  /** When set, static files served at / with an SPA fallback to index.html. */
  webDir?: string;
  /** Base for invite links, e.g. https://party.example.com. Defaults to the request's own origin. */
  publicUrl?: string;
  /** Save a full snapshot every N accepted events. */
  snapshotEvery: number;
  /** Seconds a dropped client may take to reconnect with its Colyseus reconnection token. */
  reconnectSeconds: number;
  /** Default invite lifetime in seconds; 0 means no expiry. */
  inviteTtlSeconds: number;
}

function int(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, got ${raw}`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: int("PORT", env.PORT, 2567),
    host: env.HOST || "0.0.0.0",
    databasePath: env.DATABASE_PATH || "./data/buildparty.sqlite",
    webDir: env.WEB_DIR || undefined,
    publicUrl: env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/+$/, "") : undefined,
    snapshotEvery: Math.max(1, int("SNAPSHOT_EVERY", env.SNAPSHOT_EVERY, 25)),
    reconnectSeconds: int("RECONNECT_SECONDS", env.RECONNECT_SECONDS, 60),
    inviteTtlSeconds: int("INVITE_TTL_SECONDS", env.INVITE_TTL_SECONDS, 0),
  };
}
