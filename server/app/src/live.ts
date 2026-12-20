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
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, normalize, resolve as resolvePath } from "node:path";
import express from "express";
import type { WorldReload } from "@buildparty/protocol";
import { BUILD_HEADERS } from "../../gallery/src/build-headers.ts";
import { type GameManager, type ReloadHook, type StartRequest } from "../../gamehost/src/index.ts";
import { LiveReload, type ReloadRequest, type ReloadResult } from "../../livereload/src/index.ts";
import { GameQueues, liveReloadTarget, type LiveTarget } from "../../mergequeue/src/index.ts";
import { godotEngine } from "../../engines/godot/adapter.ts";
import { oneAtATime } from "./webbuild.ts";

/** A Web export: Godot binary, game folder, output folder, timeout, log file, log line sink (T-26d). */
export type WebExport = (godot: string, src: string, out: string, timeoutMs: number, logFile: string, log?: (l: string) => void) => Promise<{ ok: boolean; detail: string }>;
/** The engine adapter's hardened Web export (server/engines/godot/webexport.ts). */
const adapterExport: WebExport = (godot, src, out, timeoutMs, logFile, log) => godotEngine({ godot }).export(src, "web", out, { timeoutMs, logFile, log });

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
  /**
   * T-26: export each base build of a party's own game to the web, served
   * members-only at `webPath()` (default on). Off: web players open the
   * image's build of the game (/worlds/<slug>/), which a restart-path change
   * never reaches.
   */
  webBuilds?: boolean;
  /** Longest a web export may take (ms). Default 5 min. */
  webExportTimeoutMs?: number;
  /** T-26d: the export (default the Godot adapter's web export; tests pass a spy). */
  exportWeb?: WebExport;
  log?: (line: string) => void;
}

/** A game folder that can be hot reloaded: a Godot project with the Reload addon registered. */
export function reloadable(dir: string): boolean {
  return existsSync(join(dir, "project.godot")) && existsSync(join(dir, "addons/bp_reload/reload.gd"));
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** T-26d: patch downloads from a sandboxed world page (no credentials: "*" never allows them). */
const PATCH_CORS = { "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin", "x-content-type-options": "nosniff" } as const;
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
  /** T-26: per party, the unguessable part of its web build paths (new for every tracked world). */
  private webKeys = new Map<string, string>();
  /** T-26: web exports by `<party>/<base>`: done, or in progress. */
  private webs = new Map<string, Promise<boolean>>();
  /** "<party>/<base>" -> when its export failed: no retry for WEB_RETRY_MS, links fall back to the image's build. */
  private webFailed = new Map<string, number>();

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
        this.log(`party ${p}: ${s.path === "restart" ? "restart" : "live patch"} for ${req.taskId ?? req.task ?? "a change"}: ${s.what}${s.reasons.length ? ` (because: ${s.reasons.join("; ")})` : ""}`);
        this.emit(p, { kind: "reload", reload: { event: "world.reloading", path: s.path, what: clip(s.what, 280), ...about(req) } });
      },
      // Counted up and down by LiveReload itself, whoever asked (merged() or a merge queue's liveTarget()).
      onSettled: (p) => {
        const n = (this.reloading.get(p) ?? 1) - 1;
        if (n > 0) this.reloading.set(p, n);
        else this.reloading.delete(p);
      },
      onUpdated: (p, req, r) => {
        // A restart runs a new base: its web build gets ready before web players reload into it.
        if (pathOf(r) === "restart") void this.webBuild(p);
        this.emit(p, {
          kind: "reload",
          reload: {
            event: "world.reloaded", path: pathOf(r), what: clip(r.what ?? "", 280), ...about(req),
            version: clip(r.version ?? req.version, 64), ms: Math.max(0, Math.round(r.ms)),
            ...(r.patch ? { patch: r.patch.slice(0, 64) } : {}), ...(r.lagging ? { lagging: r.lagging } : {}),
          },
        });
      },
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

  private async forget(partyId: string): Promise<void> {
    await this.lr.settled(partyId);
    // Exports still running write into the party's web folder: let them finish first.
    const mine = (id: string) => id.startsWith(`${partyId}/`);
    // No new page or export starts once the key is gone.
    this.webKeys.delete(partyId);
    await Promise.allSettled([...this.webs].filter(([id]) => mine(id)).map(([, p]) => p));
    this.lr.forget(partyId);
    for (const m of [this.webs, this.webFailed]) for (const id of [...m.keys()]) if (mine(id)) m.delete(id);
    rmSync(this.webDir(partyId), { recursive: true, force: true });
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
    // T-26 (PR 50 spot-check): a reload still running when the party switches games keeps its
    // folders until it is done (its revert reads the live copy that forget() deletes).
    if (!dir || !reloadable(dir)) {
      if (this.lr.game(req.partyId) !== undefined) await this.forget(req.partyId);
      return req;
    }
    if (this.lr.game(req.partyId) !== req.gameSlug) {
      if (this.lr.game(req.partyId) !== undefined) await this.forget(req.partyId);
      await this.lr.track(req.partyId, { gameSlug: req.gameSlug, dir, version: this.nextBuild(req.partyId) });
      this.webKeys.set(req.partyId, randomBytes(16).toString("hex"));
      this.log(`party ${req.partyId}: world runs its own game ${req.gameSlug} (${this.lr.label(req.partyId)}) with hot reload`);
    }
    void this.webBuild(req.partyId);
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
    // T-26d: worlds run sandboxed (opaque origin), so a patch download is a cross-origin fetch with the
    // X-BP-Game-Token header: CORS for any origin, never with credentials (the token is the only key).
    r.options("/patches/:partyId/:file", (_req, res) => {
      res.set(PATCH_CORS);
      res.set({ "access-control-allow-methods": "GET", "access-control-allow-headers": "x-bp-game-token, authorization", "access-control-max-age": "600" });
      res.status(204).end();
    });
    r.get("/patches/:partyId/:file", (req, res) => {
      res.set(PATCH_CORS);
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

  /**
   * T-26: the web page of a party's own game at its current base, for "Join
   * world" (relative to the app's origin), or undefined when the party's
   * world runs the image's build. Clients add the usual query (server,
   * token, member, name) plus `base`.
   */
  webPath(partyId: string): string | undefined {
    const key = this.webKeys.get(partyId);
    const base = this.lr.version(partyId)?.base;
    if (this.o.webBuilds === false || !key || !base) return undefined;
    const failedAt = this.webFailed.get(`${partyId}/${base}`);
    if (failedAt !== undefined) {
      if (Date.now() - failedAt < WEB_RETRY_MS) return undefined;
      void this.webBuild(partyId, base); // the wait is over: try again, the link comes back once it is built
      return undefined;
    }
    return `/party-worlds/${encodeURIComponent(partyId)}/${key}/${encodeURIComponent(base)}/index.html`;
  }

  /**
   * Exports a party's base build (default: the current one) to the web, once.
   * Resolves true when it is ready. Never throws.
   */
  webBuild(partyId: string, base = this.lr.version(partyId)?.base): Promise<boolean> {
    if (this.o.webBuilds === false || !base) return Promise.resolve(false);
    const id = `${partyId}/${base}`;
    const have = this.webs.get(id);
    if (have) return have;
    const failedAt = this.webFailed.get(id);
    if (failedAt !== undefined && Date.now() - failedAt < WEB_RETRY_MS) return Promise.resolve(false);
    const src = this.lr.buildDir(partyId, base);
    if (!src) return Promise.resolve(false);
    const out = this.webDir(partyId, base);
    const failed = () => {
      this.webs.delete(id);
      this.webFailed.set(id, Date.now());
      return false;
    };
    const run = this.exportWeb(src, out).then(
      (ok) => {
        if (!ok) return failed();
        this.webFailed.delete(id);
        this.keepNewestWebs(partyId);
        return true;
      },
      (e) => {
        this.log(`party ${partyId}: web export of ${base} failed: ${(e as Error).message}`);
        return failed();
      },
    );
    this.webs.set(id, run);
    return run;
  }

  /**
   * GET /party-worlds/:partyId/:key/:base/<file>: a party's own web build.
   * The 128-bit key is in every link the party's members get (like the game
   * token, it is what lets a page in); anything else is a 404. While the
   * build is being exported, index.html is a small page that retries.
   */
  webRouter(): express.Router {
    const r = express.Router();
    r.get("/party-worlds/:partyId/:key/:base/:file", async (req, res) => {
      // T-26d: party code never runs with the app's origin: every response (the wait and failure pages too)
      // carries the sandbox CSP, so the page is an opaque origin even opened top-level, plus CORS for its own fetches.
      res.set(BUILD_HEADERS);
      const { partyId, key, base, file } = req.params;
      const want = this.webKeys.get(partyId);
      if (!want || !safeEqual(key, want) || !/^[\w.+-]{1,64}$/.test(base) || !/^[\w.-]{1,128}$/.test(file) || file.startsWith(".")) return void res.status(404).end();
      if (this.lr.buildDir(partyId, base) === undefined || !this.webBasesServed(partyId).includes(base)) return void res.status(404).end();
      const ready = this.webs.get(`${partyId}/${base}`) ?? this.webBuild(partyId, base);
      let timer: NodeJS.Timeout | undefined;
      const done = await Promise.race([ready, new Promise<"wait">((ok) => (timer = setTimeout(() => ok("wait"), file === "index.html" ? 1500 : 120_000)))]);
      clearTimeout(timer);
      if (done !== true) {
        if (done === false && file === "index.html") {
          res.setHeader("cache-control", "no-store");
          return void res.status(503).type("html").send(FAILED_PAGE);
        }
        if (file !== "index.html") return void res.status(503).end();
        res.setHeader("cache-control", "no-store");
        return void res.type("html").send(WAIT_PAGE);
      }
      const path = normalize(join(this.webDir(partyId, base), file));
      if (!path.startsWith(this.webDir(partyId, base)) || !existsSync(path)) return void res.status(404).end();
      res.setHeader("cache-control", "private, no-store");
      res.sendFile(path);
    });
    return r;
  }

  private webDir(partyId: string, base?: string): string {
    const party = join(this.o.workDir, "web", partyId.replace(/[^\w-]/g, "_"));
    return base === undefined ? party : join(party, base.replace(/[^\w.+-]/g, "_"));
  }

  /**
   * The bases a party's web clients may load: the one the world runs and the
   * one before it (pages still on it move over on their own). Older ones are
   * 404s, so nobody can make the server export old builds again.
   */
  private webBasesServed(partyId: string): string[] {
    // By the world's current base, not the newest build: a restart that failed leaves its build behind.
    const cur = this.lr.version(partyId)?.base;
    const all = this.lr.bases(partyId);
    const i = cur === undefined ? -1 : all.indexOf(cur);
    if (i < 0) return [];
    const served = all.slice(Math.max(0, i - 1), i + 1);
    // T-96: clients reconnect to a restarted world before the restart is committed, and reload into its base at once.
    const next = this.lr.restartingTo?.(partyId);
    return next && next !== cur && all.includes(next) ? [...served, next] : served;
  }

  /** Deletes the party's web exports of bases that are no longer served (by build order, not export order). */
  private keepNewestWebs(partyId: string): void {
    const keep = new Set(this.webBasesServed(partyId));
    const dir = this.webDir(partyId);
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      // An export in progress (exportWeb's `.<base>.build-*` scratch folder) cleans up after itself.
      if (name.startsWith(".")) continue;
      const b = name.replace(/\.export\.log$/, "").replace(/\.src-[0-9a-f]+$/, "");
      if (keep.has(b)) continue;
      this.webs.delete(`${partyId}/${b}`);
      rmSync(join(dir, name), { recursive: true, force: true });
    }
  }

  /**
   * T-26d: the live world's build goes through the one hardened export path
   * (the Godot adapter's `export("web")`, server/engines/godot/webexport.ts: a copy without .git, build/ or .godot/, the
   * editor-code check, the server's own Web preset, a scrubbed environment in
   * its own namespaces, prlimit, the whole process group killed on timeout),
   * one export at a time with party builds. The export swaps the result into
   * `out` only when every file is there.
   */
  private async exportWeb(src: string, out: string): Promise<boolean> {
    const t0 = Date.now();
    const log = `${out}.export.log`;
    const run = this.o.exportWeb ?? adapterExport;
    const r = await oneAtATime(() => run(this.o.godot, src, out, this.o.webExportTimeoutMs ?? 300_000, log, (l) => this.log(l)));
    this.log(`web export ${out}: ${r.ok ? "ok" : `failed (${r.detail}, see ${log})`} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return r.ok;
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

/** index.html while a party's web build is being exported: tries again in 2 s. */
/** A failed export is not tried again for this long (each try is a Godot export). */
const WEB_RETRY_MS = 10 * 60_000;

const FAILED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>World not ready</title></head><body style="font-family:sans-serif;padding:2rem">
<p>This version of the world could not be built for the browser. Go back to the party and press "Join world" again.</p></body></html>`;

const WAIT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Getting the world ready</title><style>body{font:16px system-ui,sans-serif;background:#101418;color:#e8eef2;display:grid;place-items:center;height:100vh;margin:0}</style>
<script>setTimeout(function(){location.reload()},2000)</script></head><body><p>Getting the newest version of the world ready…</p></body></html>
`;

const pathOf = (r: ReloadResult): "live" | "restart" => (r.path === "restart" ? "restart" : "live");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
