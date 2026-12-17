/**
 * T-20b: hot reload wired into the party server (decision 0020, follow-ups 1
 * and 8). One `LiveWorlds` per app:
 *
 * - World start: every start of a party's world (Join world, Continue,
 *   Restore) goes through `resolve()` (GameManager beforeStart). When the
 *   party's own game folder (`<gamesDir>/<slug>`, where the studio merges)
 *   has the Reload addon, the world runs that folder as a tracked LiveReload
 *   build; otherwise it runs the image's build as before.
 * - Merged change: `merged()` puts what the studio merged into the party's
 *   running world (live patch or restart). With no tracked world (lobby,
 *   stopped, another game) nothing happens: the next start runs the folder.
 *   A change that fails to go live is taken back out of the folder, so it is
 *   never resent with the next change.
 * - Party events: world.reloading, world.reloaded, world.reload_failed, plus
 *   the reload's notice and status line, to every listener (the room
 *   broadcasts them, the party's agents push the Board status line and tell
 *   call-outs); "started" when a world comes up outside a reload.
 * - Patch downloads: `patchRouter()` serves `<patchDir>/<party>/<id>.pck`
 *   only to that party's members (the party's game token, or a member or host
 *   token), 403 otherwise.
 */
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import express from "express";
import type { WorldReload } from "@buildparty/protocol";
import type { GameManager, ReloadHook, StartRequest } from "../../gamehost/src/index.ts";
import { LiveReload, type ReloadRequest, type ReloadResult } from "../../livereload/src/index.ts";
import { GameQueues, liveReloadTarget, type LiveTarget } from "../../mergequeue/src/index.ts";

export type LiveEvent =
  | { kind: "reload"; reload: WorldReload }
  | { kind: "notice"; level: "info" | "warn"; text: string }
  | { kind: "status"; text: string }
  /** A world came up outside a reload (it runs everything merged so far). */
  | { kind: "started"; version: string };

export interface MergedChange {
  gameDir: string;
  /** The change's own files (relative): only these leave the folder if it cannot go live. */
  files?: string[];
  /** Who asked for it (a member's or lane's name). */
  who?: string;
  task?: string;
  taskId?: string;
}

export interface MergedOutcome {
  ok: boolean;
  /** No running world: the change goes live with the next start. */
  queued?: boolean;
  /** Nothing a player runs changed. */
  none?: boolean;
  error?: string;
  result?: ReloadResult;
}

export interface LiveWorldsOptions {
  godot: string;
  /** Party game folders, where the studio merges (config.gamesDir). */
  gamesDir: string;
  /** LiveReload's builds, mirrors, undo packs, snapshots. */
  workDir: string;
  /** Patch files clients download. */
  patchDir: string;
  failureLog?: string;
  applyTimeoutMs?: number;
  restartTimeoutMs?: number;
  log?: (line: string) => void;
}

/** A game folder that can be hot reloaded: a Godot project with the Reload addon registered. */
export function reloadable(dir: string): boolean {
  return existsSync(join(dir, "project.godot")) && existsSync(join(dir, "addons/bp_reload/reload.gd"));
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PATCH = /^p\d+-[0-9a-f]{32}\.pck$/;

export class LiveWorlds {
  readonly lr: LiveReload;
  /** T-23: one merge queue per game (wired by callers that run the harness with `submit`). */
  readonly queues = new GameQueues();
  private games?: GameManager;
  private listeners = new Set<(partyId: string, e: LiveEvent) => void>();
  private builds = new Map<string, number>();
  private reloading = new Map<string, number>();
  private lastStatus = new Map<string, string>();

  constructor(private readonly o: LiveWorldsOptions) {
    mkdirSync(o.patchDir, { recursive: true });
    this.lr = new LiveReload({
      godot: o.godot,
      workDir: o.workDir,
      patchDir: o.patchDir,
      patchUrl: (partyId, file) => `/patches/${encodeURIComponent(partyId)}/${file}`,
      host: {
        start: (r) => this.need().start(r),
        status: (id) => this.need().host.status(id),
      },
      notice: (p, text) => this.emit(p, { kind: "notice", level: /could not go live/.test(text) ? "warn" : "info", text }),
      statusLine: (p, text) => this.emit(p, { kind: "status", text }),
      failureLog: o.failureLog,
      applyTimeoutMs: o.applyTimeoutMs,
      restartTimeoutMs: o.restartTimeoutMs,
      onReloading: (p, req, s) => {
        this.reloading.set(p, (this.reloading.get(p) ?? 0) + 1);
        this.emit(p, { kind: "reload", reload: { event: "world.reloading", path: s.path, what: clip(s.what, 280), ...about(req) } });
      },
      // Counted up and down by LiveReload itself, whoever asked (merged() or a merge queue's liveTarget()).
      onSettled: (p) => {
        const n = (this.reloading.get(p) ?? 1) - 1;
        if (n > 0) this.reloading.set(p, n);
        else this.reloading.delete(p);
      },
      onUpdated: (p, req, r) =>
        this.emit(p, {
          kind: "reload",
          reload: {
            event: "world.reloaded", path: pathOf(r), what: clip(r.what ?? "", 280), ...about(req),
            version: clip(r.version ?? req.version, 64), ms: Math.max(0, Math.round(r.ms)),
            ...(r.patch ? { patch: r.patch.slice(0, 64) } : {}), ...(r.lagging ? { lagging: r.lagging } : {}),
          },
        }),
      onFailed: (p, req, r) =>
        this.emit(p, {
          kind: "reload",
          reload: {
            event: "world.reload_failed", path: pathOf(r), what: clip(r.what ?? "", 280), ...about(req),
            reason: clip(r.error ?? "unknown error", 1000), rollbackVersion: clip(r.version ?? "", 64),
          },
        }),
    });
  }

  /** Pass to the local game host (createGameManagerFromEnv / LocalGameHost `reload`). */
  hook(): ReloadHook {
    return this.lr.hook();
  }

  /** Wires the game manager: starts go through resolve(); a world coming up outside a reload is "started". */
  attach(games: GameManager): void {
    this.games = games;
    games.setBeforeStart((req) => this.resolve(req));
    games.onChange((v) => {
      const was = this.lastStatus.get(v.partyId);
      this.lastStatus.set(v.partyId, v.status);
      if (v.status === "running" && was !== "running" && !this.reloading.get(v.partyId)) {
        this.emit(v.partyId, { kind: "started", version: v.version });
      }
    });
  }

  onEvent(fn: (partyId: string, e: LiveEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The game folder the studio merges a party's game into. */
  gameDir(slug: string): string | undefined {
    return SLUG.test(slug) ? join(this.o.gamesDir, slug) : undefined;
  }

  /**
   * GameManager beforeStart: a party's own reloadable game runs as a tracked
   * build ("v1", "v2", ...; with its live patches). Other games run as asked.
   */
  async resolve(req: StartRequest): Promise<StartRequest> {
    const dir = this.gameDir(req.gameSlug);
    if (!dir || !reloadable(dir)) {
      if (this.lr.game(req.partyId) !== undefined) this.lr.forget(req.partyId);
      return req;
    }
    if (this.lr.game(req.partyId) !== req.gameSlug) {
      if (this.lr.game(req.partyId) !== undefined) this.lr.forget(req.partyId);
      await this.lr.track(req.partyId, { gameSlug: req.gameSlug, dir, version: this.nextBuild(req.partyId) });
      this.log(`party ${req.partyId}: world runs its own game ${req.gameSlug} (${this.lr.label(req.partyId)}) with hot reload`);
    }
    return { ...req, version: this.lr.version(req.partyId)!.base };
  }

  /**
   * The studio merged a change into a party's game folder: put it in the
   * running world. Never throws.
   */
  async merged(partyId: string, c: MergedChange): Promise<MergedOutcome> {
    const slug = this.lr.game(partyId);
    if (slug === undefined || resolvePath(this.gameDir(slug) ?? "") !== resolvePath(c.gameDir)) {
      // No world for this party's game yet: it starts on the folder as it is.
      return { ok: true, queued: true };
    }
    const req: ReloadRequest = {
      partyId, gameDir: c.gameDir, version: this.nextBuild(partyId), revertOnFailure: true,
      ...(c.files?.length ? { files: c.files } : {}),
      ...(c.who ? { who: c.who } : {}), ...(c.task ? { task: c.task } : {}), ...(c.taskId ? { taskId: c.taskId } : {}),
    };
    try {
      const r = await this.lr.apply(req);
      if (!r.ok) return { ok: false, error: r.error ?? "the update could not go live", result: r };
      return { ok: true, result: r, ...(r.queued ? { queued: true } : {}), ...(r.path === "none" ? { none: true } : {}) };
    } catch (e) {
      // apply() rejects only for an untracked party (forgotten meanwhile): same as no world.
      this.log(`party ${partyId}: hot reload skipped (${(e as Error).message}); the change applies on the next world start`);
      return { ok: true, queued: true };
    }
  }

  /** T-23's live step for a party's merge queue, through this app's LiveReload. */
  liveTarget(partyId: string): LiveTarget {
    return liveReloadTarget(this.lr, partyId);
  }

  /**
   * GET /patches/:partyId/:file for the game's Reload addon. Members only:
   * the party's game token (X-BP-Game-Token, what every client in the world
   * holds) or a member or host token (Authorization: Bearer).
   */
  patchRouter(auth: { isMember(partyId: string, token: string): boolean }): express.Router {
    const r = express.Router();
    r.get("/patches/:partyId/:file", (req, res) => {
      const { partyId, file } = req.params;
      if (!partyId || !file || !PATCH.test(file) || partyId.includes("/") || partyId.includes("..")) return void res.status(404).end();
      const gameToken = req.get("x-bp-game-token") ?? "";
      const bearer = /^Bearer\s+(.+)$/i.exec(req.get("authorization") ?? "")?.[1] ?? "";
      const party = this.games?.view(partyId);
      const okGame = gameToken !== "" && party?.token !== undefined && party.token !== "" && safeEqual(gameToken, party.token);
      const okMember = bearer !== "" && auth.isMember(partyId, bearer);
      if (!okGame && !okMember) return void res.status(403).json({ error: "party members only" });
      const path = join(this.o.patchDir, partyId, file);
      if (!existsSync(path) || !statSync(path).isFile()) return void res.status(404).end();
      res.setHeader("cache-control", "private, no-store");
      res.sendFile(path, { headers: { "content-type": "application/octet-stream" } });
    });
    return r;
  }

  private nextBuild(partyId: string): string {
    const n = (this.builds.get(partyId) ?? 0) + 1;
    this.builds.set(partyId, n);
    return `v${n}`;
  }

  private need(): GameManager {
    if (!this.games) throw new Error("LiveWorlds.attach(games) was not called");
    return this.games;
  }

  private emit(partyId: string, e: LiveEvent): void {
    for (const fn of this.listeners) {
      try {
        fn(partyId, e);
      } catch (err) {
        this.log(`live event listener failed: ${(err as Error).message}`);
      }
    }
  }

  private log(line: string): void {
    (this.o.log ?? ((l: string) => console.log(l)))(`[live] ${line}`);
  }
}

function about(req: ReloadRequest): { who?: string; task?: string; taskId?: string } {
  return {
    ...(req.who ? { who: clip(req.who, 80) } : {}),
    ...(req.task ? { task: clip(req.task, 280) } : {}),
    ...(req.taskId ? { taskId: clip(req.taskId, 64) } : {}),
  };
}

const pathOf = (r: ReloadResult): "live" | "restart" => (r.path === "restart" ? "restart" : "live");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
