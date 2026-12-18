/**
 * GameHost (T-22): one game server per party, wherever it runs.
 * Decision: docs/decisions/0022-game-hosting.md.
 */

/** Matches the protocol's `game.status`. */
export type GameStatus = "starting" | "running" | "stopped" | "crashed";

export type HostKind = "local" | "edgegap";

export interface StartRequest {
  partyId: string;
  /** Folder name under games/ (and /app/worlds/ in the image). */
  gameSlug: string;
  /** Free-form build label shown to players, e.g. "main" or a commit. */
  version: string;
  /**
   * T-20 hot-reload restart: a new version of the same game keeps the party's
   * game token, so connected players can come back on their own (local host).
   */
  keepToken?: boolean;
}

export interface StartResult {
  /**
   * Where clients connect. Local: the path `/play/<partyId>` on the app's own
   * origin (the client turns it into ws:// or wss://). Edgegap: a full wss:// URL.
   */
  url: string;
  /** The party's game token: the game server refuses peers without it. */
  token: string;
}

export interface GameInfo {
  partyId: string;
  gameSlug: string;
  version: string;
  host: HostKind;
  status: GameStatus;
  url: string;
  token: string;
  /** Crash restarts since the last start(). */
  restarts: number;
  /** Plain words for the last crash or failure. */
  error?: string;
}

export interface LogLine {
  /** ms since epoch */
  t: number;
  partyId: string;
  /** stdout or stderr of the game server, or "host" for the manager's own lines. */
  stream: "stdout" | "stderr" | "host";
  line: string;
}

/** Where the /play proxy sends a party's WebSocket (local adapter only). */
export interface ProxyTarget {
  host: string;
  port: number;
}

export interface GameHost {
  readonly kind: HostKind;
  /** Starts (or returns the already running) game server for a party. */
  start(req: StartRequest): Promise<StartResult>;
  /** Stops it; status becomes "stopped". No-op when nothing runs. */
  stop(partyId: string, reason?: string): Promise<void>;
  status(partyId: string): GameInfo | undefined;
  /** Newest last, at most `limit` lines. */
  logs(partyId: string, limit?: number): LogLine[];
  /** Status changes (starting, running, stopped, crashed, restarts). */
  onChange(listener: (info: GameInfo) => void): () => void;
  /** Local adapter: the port the proxy forwards to while running. */
  target?(partyId: string): ProxyTarget | undefined;
  /**
   * T-24d / T-26c: the world-ticket public key (PEM, Tickets.worldVerifyKey).
   * Game servers started from now on get it (local adapter: env BP_WORLD_KEY
   * plus --party=<id>) and then take signed world tickets only, deriving each
   * player's member id from them. It verifies only: a world cannot mint.
   */
  setWorldVerifyKey?(pem: string): void;
  /** Stops every game server. */
  close(): Promise<void>;
}
