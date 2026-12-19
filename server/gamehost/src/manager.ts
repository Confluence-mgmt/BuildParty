/**
 * GameManager (T-22): what the party server talks to. Wraps one GameHost,
 * counts players per party (the /play proxy reports connections), stops a
 * world after `idleMs` with nobody in it, and raises a notice when a world
 * gives up after its restarts.
 */
import type { GameHost, GameInfo, LogLine, ProxyTarget, StartRequest, StartResult } from "./types.ts";
import { Emitter } from "./util.ts";

export interface GameView extends GameInfo {
  /** Open connections through the /play proxy (local host only). */
  players: number;
}

export interface ManagerOptions {
  /** Stop a world after this long with 0 players (ms; 0 = never). Default 10 minutes [guess]. */
  idleMs?: number;
  /** Called with plain words when a party's world needs the party's attention. */
  notice?: (partyId: string, text: string) => void;
  /**
   * T-20b hot reload: every start (join, continue, restore restart) goes
   * through this first; it may pick the version to run (the party's own live
   * build). Not called for a hot-reload restart (`keepToken`), which already
   * names its build.
   */
  beforeStart?: (req: StartRequest) => StartRequest | Promise<StartRequest>;
}

export class GameManager {
  private players = new Map<string, number>();
  private idle = new Map<string, NodeJS.Timeout>();
  private changes = new Emitter<GameView>();
  private notices = new Emitter<{ partyId: string; text: string }>();
  private readonly idleMs: number;
  private unsubscribe: () => void;

  constructor(
    readonly host: GameHost,
    private opts: ManagerOptions = {},
  ) {
    this.idleMs = opts.idleMs ?? 10 * 60_000;
    this.unsubscribe = host.onChange((info) => this.onHostChange(info));
  }

  get kind(): GameHost["kind"] {
    return this.host.kind;
  }

  /** T-24d / T-26c: hand the world-ticket public key to the host (true when it takes it; Edgegap does not yet). */
  setWorldVerifyKey(pem: string): boolean {
    if (!this.host.setWorldVerifyKey) return false;
    this.host.setWorldVerifyKey(pem);
    return true;
  }

  private starting = new Map<string, Promise<StartResult | undefined>>();

  /** Starts a party's world; concurrent starts for one party share one call (any host). */
  async start(req: StartRequest): Promise<StartResult> {
    if (this.closed) throw new Error("the game host is shutting down");
    const prev = this.starting.get(req.partyId) ?? Promise.resolve(undefined);
    const run = prev.catch(() => undefined).then(async () => {
      if (this.closed) throw new Error("the game host is shutting down");
      return this.host.start(await this.prepare(req));
    });
    this.starting.set(req.partyId, run);
    try {
      const r = await run;
      this.armIdle(req.partyId);
      return r;
    } finally {
      if (this.starting.get(req.partyId) === run) this.starting.delete(req.partyId);
    }
  }

  /**
   * T-24 "Continue a world" (any member): starts the game when the party's
   * world is off; the same game already up is left as it is; another game up
   * is never replaced (throws). Queued with start(), so it can't override a
   * host's game switch that lands first.
   */
  async startIfIdle(req: StartRequest): Promise<GameView | undefined> {
    if (this.closed) throw new Error("the game host is shutting down");
    const prev = this.starting.get(req.partyId) ?? Promise.resolve(undefined);
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        const cur = this.view(req.partyId);
        if (cur && (cur.status === "running" || cur.status === "starting")) {
          if (cur.gameSlug !== req.gameSlug) throw new Error(`another game (${cur.gameSlug}) is running; the host can switch it from the lobby`);
          return undefined;
        }
        if (this.closed) throw new Error("the game host is shutting down");
        return this.host.start(await this.prepare(req));
      });
    this.starting.set(req.partyId, run);
    try {
      if (await run) this.armIdle(req.partyId);
      return this.view(req.partyId);
    } finally {
      if (this.starting.get(req.partyId) === run) this.starting.delete(req.partyId);
    }
  }

  /** Bumped by every stop, so a restart in flight knows not to bring the world back. */
  private stops = new Map<string, number>();
  /** Stops still saving and quitting, per party. */
  private stopping = new Map<string, number>();
  private closed = false;

  /** Every stop that is not a restart's own goes through here. */
  private hostStop(partyId: string, reason?: string): Promise<void> {
    this.stops.set(partyId, (this.stops.get(partyId) ?? 0) + 1);
    this.stopping.set(partyId, (this.stopping.get(partyId) ?? 0) + 1);
    return this.host.stop(partyId, reason).finally(() => {
      const n = (this.stopping.get(partyId) ?? 1) - 1;
      if (n > 0) this.stopping.set(partyId, n);
      else this.stopping.delete(partyId);
    });
  }

  stop(partyId: string, reason?: string): Promise<void> {
    this.clearIdle(partyId);
    return this.hostStop(partyId, reason);
  }

  /**
   * T-24 restore: a running world restarts on the restored save (stop saves
   * and quits, the next start loads the newest save); a world that is not
   * running stays off, and so does one of another game than `onlyGame`.
   * Returns the world's view afterwards.
   */
  async restart(partyId: string, reason = "restart", onlyGame?: string): Promise<GameView | undefined> {
    // Runs in the party's start queue, so a Join world that comes in
    // meanwhile happens before or after it, never in the middle (a restart
    // must not bring back a game the host just switched away from).
    // A stop (host's Stop, idle, shutdown) from now on, or one still saving
    // and quitting, wins: the world stays off.
    const stopsBefore = this.stops.get(partyId) ?? 0;
    const stoppedSince = () => this.closed || (this.stops.get(partyId) ?? 0) !== stopsBefore || this.stopping.has(partyId);
    const prev = this.starting.get(partyId) ?? Promise.resolve(undefined);
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        const cur = this.view(partyId);
        if (!cur || (cur.status !== "running" && cur.status !== "starting")) return undefined;
        if (onlyGame !== undefined && cur.gameSlug !== onlyGame) return undefined;
        if (stoppedSince()) return undefined;
        this.clearIdle(partyId);
        await this.host.stop(partyId, reason);
        if (stoppedSince()) return undefined;
        return this.host.start(await this.prepare({ partyId, gameSlug: cur.gameSlug, version: cur.version }));
      });
    this.starting.set(partyId, run);
    try {
      if (await run) this.armIdle(partyId);
      return this.view(partyId);
    } finally {
      if (this.starting.get(partyId) === run) this.starting.delete(partyId);
    }
  }

  /** T-20b: set (or replace) the beforeStart hook after construction (the app wires hot reload later). */
  setBeforeStart(fn: ManagerOptions["beforeStart"]): void {
    this.opts.beforeStart = fn;
  }

  private async prepare(req: StartRequest): Promise<StartRequest> {
    return req.keepToken || !this.opts.beforeStart ? req : this.opts.beforeStart(req);
  }

  view(partyId: string): GameView | undefined {
    const info = this.host.status(partyId);
    return info ? { ...info, players: this.players.get(partyId) ?? 0 } : undefined;
  }

  logs(partyId: string, limit?: number): LogLine[] {
    return this.host.logs(partyId, limit);
  }

  /** Where the proxy forwards a party's WebSocket; only while running locally. */
  target(partyId: string): ProxyTarget | undefined {
    return this.host.target?.(partyId);
  }

  onChange(listener: (v: GameView) => void): () => void {
    return this.changes.on(listener);
  }

  /** Raise a notice for a party (the host's world sessions use it too). */
  notice(partyId: string, text: string): void {
    this.opts.notice?.(partyId, text);
    this.notices.emit({ partyId, text });
  }

  /** Plain-words notices for a party (a world that crashed for good). */
  onNotice(listener: (n: { partyId: string; text: string }) => void): () => void {
    return this.notices.on(listener);
  }

  /** The proxy opened a player connection. */
  playerOpened(partyId: string): void {
    this.players.set(partyId, (this.players.get(partyId) ?? 0) + 1);
    this.clearIdle(partyId);
    this.emit(partyId);
  }

  /** The proxy closed a player connection. */
  playerClosed(partyId: string): void {
    const n = Math.max(0, (this.players.get(partyId) ?? 0) - 1);
    if (n === 0) this.players.delete(partyId);
    else this.players.set(partyId, n);
    if (n === 0) this.armIdle(partyId);
    this.emit(partyId);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const t of this.idle.values()) clearTimeout(t);
    this.idle.clear();
    this.unsubscribe();
    await this.host.close();
  }

  private emit(partyId: string): void {
    const v = this.view(partyId);
    if (v) this.changes.emit(v);
  }

  private onHostChange(info: GameInfo): void {
    if (info.status === "stopped" || info.status === "crashed") this.clearIdle(info.partyId);
    if (info.status === "crashed") {
      this.notice(info.partyId, `The game world crashed and did not come back (${info.error ?? "no reason given"}). Press "Join world" to try again.`);
    }
    this.changes.emit({ ...info, players: this.players.get(info.partyId) ?? 0 });
  }

  private armIdle(partyId: string): void {
    this.clearIdle(partyId);
    // Players are counted at the /play proxy; Edgegap clients connect straight
    // to Edgegap, so there is no count and no idle stop (its max_duration applies).
    if (!this.idleMs || this.host.kind !== "local" || (this.players.get(partyId) ?? 0) > 0) return;
    const t = setTimeout(() => {
      this.idle.delete(partyId);
      const s = this.host.status(partyId)?.status;
      if ((this.players.get(partyId) ?? 0) === 0 && (s === "running" || s === "starting")) {
        void this.hostStop(partyId, `idle: no players for ${Math.round(this.idleMs / 1000)} s`);
      }
    }, this.idleMs);
    t.unref();
    this.idle.set(partyId, t);
  }

  private clearIdle(partyId: string): void {
    const t = this.idle.get(partyId);
    if (t) clearTimeout(t);
    this.idle.delete(partyId);
  }
}
