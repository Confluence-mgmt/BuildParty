import { dirname, join, resolve } from "node:path";

/** Which models the party's agents use (T-15). */
export type ModelMode = "live" | "fake" | "none";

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
  /** T-15: where party games are written (games/<slug>/). Default: next to the database. */
  gamesDir: string;
  /** T-15: where finished builds are served from, at /play/<slug>/. Default: next to the database. */
  playDir: string;
  /**
   * T-15: the agents' models. live: Claude (needs ANTHROPIC_API_KEY); fake:
   * scripted test models, $0; none: built-in wording only. Default: live with
   * a key, else none.
   */
  models: ModelMode;
  /**
   * T-33: the publish safety classifier's models (SAFETY_MODELS, same values;
   * default: `models`). The remix-live e2e runs the real Haiku checks while the
   * party chat stays scripted.
   */
  safetyModels?: ModelMode;
  /** T-15: Director waits (pitches, votes, review) and each realize question, in ms. */
  waits: { pitchMs: number; voteMs: number; reviewMs: number; questionMs: number };
  /** T-27: account ids that are admins (ADMIN_ACCOUNT_IDS, comma separated). Nothing else makes an admin. */
  adminIds: string[];
  /**
   * T-94: FIRST_PLAYABLE_TASKS=n publishes the game and opens its world once the
   * plan's first n tasks are done (none failed); the rest keeps building and lands
   * live. 0 (the default) publishes after the whole plan.
   */
  firstPlayableTasks?: number;
}

function int(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, got ${raw}`);
  return n;
}

function models(raw: string | undefined, hasKey: boolean, name = "BUILDPARTY_MODELS"): ModelMode {
  if (raw === undefined || raw === "") return hasKey ? "live" : "none";
  if (raw === "live" || raw === "fake" || raw === "none") return raw;
  throw new Error(`${name} must be live, fake or none, got ${raw}`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databasePath = env.DATABASE_PATH || "./data/buildparty.sqlite";
  const dataDir = databasePath === ":memory:" ? resolve("./data") : dirname(resolve(databasePath));
  return {
    port: int("PORT", env.PORT, 2567),
    host: env.HOST || "0.0.0.0",
    databasePath,
    webDir: env.WEB_DIR || undefined,
    publicUrl: env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/+$/, "") : undefined,
    snapshotEvery: Math.max(1, int("SNAPSHOT_EVERY", env.SNAPSHOT_EVERY, 25)),
    reconnectSeconds: int("RECONNECT_SECONDS", env.RECONNECT_SECONDS, 60),
    inviteTtlSeconds: int("INVITE_TTL_SECONDS", env.INVITE_TTL_SECONDS, 0),
    gamesDir: resolve(env.GAMES_DIR || join(dataDir, "games")),
    playDir: resolve(env.PLAY_DIR || join(dataDir, "play")),
    models: models(env.BUILDPARTY_MODELS, !!env.ANTHROPIC_API_KEY),
    ...(env.SAFETY_MODELS ? { safetyModels: models(env.SAFETY_MODELS, !!env.ANTHROPIC_API_KEY, "SAFETY_MODELS") } : {}),
    // [guess] 5, 3 and 5 minutes for the Director (T-13), 60 s per realize question (T-14); the host can skip.
    waits: {
      pitchMs: int("PITCH_WAIT_MS", env.PITCH_WAIT_MS, 5 * 60_000),
      voteMs: int("VOTE_WAIT_MS", env.VOTE_WAIT_MS, 3 * 60_000),
      reviewMs: int("REVIEW_WAIT_MS", env.REVIEW_WAIT_MS, 5 * 60_000),
      questionMs: int("QUESTION_WAIT_MS", env.QUESTION_WAIT_MS, 60_000),
    },
    firstPlayableTasks: int("FIRST_PLAYABLE_TASKS", env.FIRST_PLAYABLE_TASKS, 0),
    adminIds: (env.ADMIN_ACCOUNT_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}
