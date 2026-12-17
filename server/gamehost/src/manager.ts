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
    private readonly opts: ManagerOptions = {},
  ) {
    this.idleMs = opts.idleMs ?? 10 * 60_000;
    this.unsubscribe = host.onChange((info) => this.onHostChange(info));
  }

  get kind(): GameHost["kind"] {
    return this.host.kind;
  }

  private starting = new Map<string, Promise<StartResult | undefined>>();

  /** Starts a party's world; concurrent starts for one party share one call (any host). */
  async start(req: StartRequest): Promise<StartResult> {
    const prev = this.starting.get(req.partyId) ?? Promise.resolve(undefined);
    const run = prev.catch(() => undefined).then(() => this.host.start(req));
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
    const prev = this.starting.get(req.partyId) ?? Promise.resolve(undefined);
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        const cur = this.view(req.partyId);
        if (cur && (cur.status === "running" || cur.status === "starting")) {
          if (cur.gameSlug !== req.gameSlug) throw new Error(`another game (${cur.gameSlug}) is running; the host can switch it from the lobby`);
          return undefined;
        }
        return this.host.start(req);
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
  private bumpStops(partyId: string): void {
    this.stops.set(partyId, (this.stops.get(partyId) ?? 0) + 1);
  }

  stop(partyId: string, reason?: string): Promise<void> {
    this.clearIdle(partyId);
    this.bumpStops(partyId);
    return this.host.stop(partyId, reason);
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
    const prev = this.starting.get(partyId) ?? Promise.resolve(undefined);
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        const cur = this.view(partyId);
        if (!cur || (cur.status !== "running" && cur.status !== "starting")) return undefined;
        if (onlyGame !== undefined && cur.gameSlug !== onlyGame) return undefined;
        this.clearIdle(partyId);
        const stopsBefore = this.stops.get(partyId) ?? 0;
        await this.host.stop(partyId, reason);
        // Someone stopped the world meanwhile (host's Stop, idle): it stays off.
        if ((this.stops.get(partyId) ?? 0) !== stopsBefore) return undefined;
        return this.host.start({ partyId, gameSlug: cur.gameSlug, version: cur.version });
      });
    this.starting.set(partyId, run);
    try {
      if (await run) this.armIdle(partyId);
      return this.view(partyId);
    } finally {
      if (this.starting.get(partyId) === run) this.starting.delete(partyId);
    }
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
        this.bumpStops(partyId);
        void this.host.stop(partyId, `idle: no players for ${Math.round(this.idleMs / 1000)} s`);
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
