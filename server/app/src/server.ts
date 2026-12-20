/**
 * The party server (T-10): Colyseus (WebSocket transport) plus HTTP routes.
 *
 * HTTP:
 * - GET  /health                       200 {ok, protocol, parties}
 * - POST /parties                      {hostName?, budgetUsd?, mode?, inviteTtlSeconds?}
 *                                      201 {partyId, inviteUrl, inviteToken, hostToken, hostMemberId, inviteExpiresAt}
 * - GET  /invite/:token                200 join info, 404 unknown, 410 revoked or expired
 * - POST /parties/:id/code             UI-2: the party's 4-letter room code, 200 {code, off}. The host's token makes
 *                                      (or renews) it; a member's token only reads it (404 while there is none);
 *                                      404 {off: true} while turned off, until the host sends {enable: true}
 * - DELETE /parties/:id/code           UI-2: host only; turns the code off (it stays off) and revokes its invite
 * - GET  /code/:code                   UI-2: 200 {partyId, inviteToken, hostName, members, full}, 404 unknown or dead
 * - POST /parties/:id/invites          host only (Authorization: Bearer <hostToken>), {ttlSeconds?}
 *                                      201 {inviteToken, inviteUrl, expiresAt}
 * - DELETE /parties/:id/invites/:token host only; 204, or 404 when not a live invite of this party
 * - GET  /parties/:id                  200 {partyId, phase, members, maxMembers}; loads the room if needed
 * - GET  /play/:slug/...                a party's build (T-15), from PLAY_DIR
 *                                      (a gallery game's follow the gallery's canView, T-31b)
 * - GET  /game-files/:slug/.buildparty/style-frames/:file   style frame images for the Board (T-15, T-25)
 * - POST /parties/:id/ticket[?use=build] T-32a: a signed /play ticket (Bearer member or host token) {ticket, memberId, expiresAt}
 * - WS   /play/:partyId?ticket=...      T-32a: the world proxy checks the ticket before it takes a slot
 * - POST /parties/:id/callouts         T-21 call-outs (member token), GET /callout-shots/:id/:file (src/callouts.ts)
 * - /parties/:id/library[/item|/pin|/change], GET /library/preview   UI-8 asset browser (src/library.ts)
 * - /auth/...                           accounts (T-27): passkeys, guest claim, My games (server/auth)
 * - GET /games/:id/remix-info, POST /games/:id/remix, GET /parties/:id/remix   T-30 remix (src/remix.ts)
 * - /api/gallery/..., /gallery/:slug, /gallery-files/..., /gallery-covers/...   the gallery (T-29, server/gallery), with a game store
 * - GET /metrics, GET /api/admin/health   T-39 observability, admins only (server/obs)
 * - /safety/...                         T-31 publish safety: policy, content levels, reports, admin queue (server/safety)
 * - opts.routes (main.ts: server/worlds' "Continue a world" routes under /parties/:id/worlds, T-24)
 * - static WEB_DIR at / (SPA fallback to index.html), when set
 */
import type { GameStore } from "../../gamestore/src/index.ts";
import { mountExport } from "./export.ts";
import { desktopLinks, mountDesktop, type DesktopExporter } from "./desktop.ts";
import { createGallery, scrubFile, splitPlayTicket, type Gallery, type GalleryDeps } from "../../gallery/src/index.ts";
import { BUILD_HEADERS } from "../../gallery/src/build-headers.ts";
import { clientAddress, isTicket, parseTrustedProxy, WORLD_TICKET_TTL_SECONDS } from "../../auth/src/index.ts";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { isRobloxGame, NO_LIVE_WORLD } from "./robloxbuild.ts";
import express, { type Request, type Response } from "express";
import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { z } from "zod";
import { PartyMode, PROTOCOL_VERSION } from "@buildparty/protocol";
import { MAX_MEMBERS } from "@buildparty/board";
import type { Config } from "./config.ts";
import { newToken, Store } from "./db.ts";
import { Party } from "./party.ts";
import { internalCreateOptions, PartyRoom, setRoomDeps, type RoomDeps } from "./room.ts";
import { stubBuddyFactory, type BuddyGatewayFactory } from "./buddy.ts";
import { addressKey, RateLimiter } from "./ratelimit.ts";
import { PartyCreateLimiter, RequestGuard, WS_LIMITS, type ClassLimit, type RouteClass, type SERVER_TIMEOUTS } from "./limits.ts";
import { attachPlayProxy, createGameManagerFromEnv, defaultWorldsDir, publicGame, type GameManager } from "./game.ts";
import { createAccounts } from "./accounts.ts";
import { mountCallouts } from "./callouts.ts";
import { mountUploads } from "./uploads.ts";
import { mountLibrary } from "./library.ts";
import { mountPublishFreeze, mountRemix } from "./remix.ts";
import { linkLive, type PublishedLookup, type WorldsLike } from "../../remix/src/index.ts";
import type { LiveWorlds } from "./live.ts";
import { createSafetyFor } from "./safety.ts";
import { ShotKeeper, styleFramePath, type ShotKeeperOptions } from "./shots.ts";
import { normaliseCode, ROOM_CODE_INVITE_TTL_S, RoomCodes } from "./roomcode.ts";
import { mountBudget } from "../../budget/src/index.ts";
import { mountObs } from "../../obs/src/index.ts";
import { workersMode } from "./workers.ts";
import type { GalleryControl, GameInfo, Safety } from "../../safety/src/index.ts";

export const ROOM_NAME = "party";

/** A raw upgrade request seen through the bit of Express's Request that clientAddress reads. */
function expressLike(req: import("node:http").IncomingMessage): Request {
  const get = (name: string) => {
    const v = req.headers[name.toLowerCase()];
    return Array.isArray(v) ? v.join(", ") : v;
  };
  return { get, header: get, headers: req.headers, socket: req.socket } as unknown as Request;
}
export const MAX_WS_PAYLOAD = WS_LIMITS.partyMaxPayload;

const CreateBody = z
  .object({
    hostName: z.string().trim().min(1).max(200).optional(),
    budgetUsd: z.number().nonnegative().max(10_000).optional(),
    mode: PartyMode.optional(),
    inviteTtlSeconds: z.number().int().min(60).max(60 * 60 * 24 * 30).optional(),
  })
  .strict();

const GameBody = z
  .object({
    gameSlug: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
    version: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/).optional(),
  })
  .strict();

const InviteBody = z.object({ ttlSeconds: z.number().int().min(60).max(60 * 60 * 24 * 30).optional() }).strict();

export interface PartyServer {
  server: Server;
  store: Store;
  /** T-29: the gallery (when a game store is set); T-30 and T-31 drive it. */
  gallery?: Gallery;
  /** Resolves once the server listens; returns the bound port. */
  listen(): Promise<number>;
  /** Room for a party, created (restored from storage) if needed. */
  ensureRoom(partyId: string): Promise<PartyRoom | undefined>;
  /** T-31: publish checks, content levels, reports, moderation (T-29's gallery calls it). */
  safety: Safety;
  /** T-44: /health answers 503 from now on, so the proxy stops routing here (shutdown's first step). */
  drain(): void;
  close(): Promise<void>;
}

export interface PartyServerOptions {
  /**
   * Extra HTTP routes, mounted after the party routes and before the web
   * client's static files (T-24: "Continue a world", see server/worlds). Gets
   * the party store for token checks.
   */
  routes?: (app: express.Application, store: Store) => void;
  /** T-27 My games: a party's last-played time from its game worlds (T-24), when it has any. */
  lastPlayed?: (partyId: string) => number | undefined;
  /** The agents per party. Default: the stub buddy (tests). */
  buddies?: BuddyGatewayFactory;
  /** Agents that need the server's store (buddy memory): `npm start` passes the real ones (src/agents.ts). Wins over `buddies`. */
  agents?: (store: Store) => BuddyGatewayFactory;
  /** Override per-member rate limits (tests). */
  rate?: RoomDeps["rate"];
  chatRate?: RoomDeps["chatRate"];
  joinRate?: RoomDeps["joinRate"];
  /** T-21: call-outs per member (default one every 3 s, burst 3). */
  calloutRate?: { perSecond: number; burst: number };
  /** UI-8: the free asset library (default: opened from BP_ASSET_CATALOG_DIR). */
  library?: () => Promise<import("../../assets/catalog/catalog.ts").Catalog | undefined>;
  /** T-32a: call-out screenshot quota, TTL and upload budget (tests). */
  shots?: Partial<Pick<ShotKeeperOptions, "quotaBytes" | "ttlMs" | "upload" | "now">>;
  /** POST /parties per client IP per minute. */
  createPerMinute?: number;
  /**
   * UI-2: room-code lookups (GET /code/:code) per minute, on top of the route class: per client (default 10),
   * per IPv6 /48 (30) and for the whole server (120); unknown codes also spend a server-wide miss budget (60).
   */
  codeLookup?: { perClient?: number; perPrefix48?: number; global?: number; misses?: number; lockMs?: number };
  /** T-41: party creation per IPv6 /48 and for the whole server, per minute (defaults 30 and 120). */
  partyCreate?: { perPrefix48?: number; global?: number };
  /** T-41: per route class limits (tests). See src/limits.ts and docs/ops/routes.md. */
  limits?: Partial<Record<RouteClass, Partial<ClassLimit>>>;
  /** T-41: rate-limit clients on this machine (loopback) too; off by default (dev, tests, e2e). */
  limitLoopback?: boolean;
  /** T-41: slow-client timeouts on the HTTP server (tests). */
  timeouts?: Partial<typeof SERVER_TIMEOUTS>;
  /** T-41: /play world proxy message caps per connection (tests). */
  playMessages?: { maxBytes?: number; perSecond?: number; burst?: number };
  /**
   * T-22 game worlds. Default: built from the environment (server/gamehost
   * createGameManagerFromEnv); null turns them off.
   */
  games?: GameManager | null;
  /** Folder of built worlds (<slug>/web is served at /worlds/<slug>/). Default BP_WORLDS_DIR or /app/worlds. */
  worldsDir?: string;
  /** T-28: the game store; mounts GET /games/:id/export (download the Godot project). */
  gameStore?: GameStore;
  /** World for join-world when the party has no gameSlug yet. Default BP_DEFAULT_WORLD or mp-smoke. */
  defaultWorld?: string;
  /**
   * T-30: remix public games (needs gameStore). `published` defaults to the
   * gallery's (T-29) live published version; tests may bring their own.
   * `worlds` copies a save for "start from their world".
   */
  remix?: { published?: PublishedLookup; worlds?: WorldsLike };
  /** T-29 gallery hooks: T-31's publish checks and report handler, T-30's remix link, covers. */
  gallery?: Pick<GalleryDeps, "checks" | "report" | "remixUrl" | "screenshot" | "generateCover">;
  /**
   * T-20b hot reload: a party's own game runs as a tracked build, merged
   * changes go into the running world, `world` events and notices go to the
   * party, and /patches/ serves patch files to members. Pass the same
   * LiveWorlds to the agents (src/agents.ts) and the local game host.
   */
  live?: LiveWorlds;
  /**
   * T-45: desktop downloads (Windows, Linux, macOS unsigned) of Godot games, on
   * the gallery page and for the party. Off when absent (boot.ts turns it on
   * when GODOT and the desktop export templates are there).
   */
  desktop?: { exporter: DesktopExporter; buildsDir?: string };
  /** T-31: what moderation calls on the gallery (T-29) to hide or unpublish, and game titles and owners for the admin queue. */
  moderation?: { gallery?: GalleryControl; describe?: (gameId: string) => GameInfo | undefined };
}

export function createPartyServer(config: Config, opts: PartyServerOptions = {}): PartyServer {
  /** T-44: set by drain() when shutdown starts; /health then answers 503. */
  let draining = false;
  const store = new Store(config.databasePath);
  let games: GameManager | undefined;
  if (opts.games !== undefined) games = opts.games ?? undefined;
  else {
    const made = createGameManagerFromEnv(process.env);
    games = made.manager;
    console.log(`[buildparty] ${made.summary}`);
  }
  // T-24d: worlds check each player's signed world ticket themselves (the same
  // key the /play proxy checks with) and take the member id from it.
  games?.setWorldVerifyKey(store.tickets.worldVerifyKey());
  const worldsDir = opts.worldsDir ?? defaultWorldsDir();
  const defaultWorld = opts.defaultWorld ?? (process.env.BP_DEFAULT_WORLD || "mp-smoke");
  // A world that crashed for good tells everyone in the party (Board notice).
  games?.onNotice(({ partyId, text }) => {
    const room = matchMaker.getLocalRoomById(partyId) as PartyRoom | undefined;
    room?.broadcast("notice", { v: PROTOCOL_VERSION, type: "notice", level: "error", text: text.slice(0, 4000), code: "world-crashed" });
  });
  // T-20b: hot-reload events to everyone in the party.
  if (games && opts.live) opts.live.attach(games);
  opts.live?.onEvent((partyId, e) => {
    const room = matchMaker.getLocalRoomById(partyId) as PartyRoom | undefined;
    if (!room) return;
    if (e.kind === "reload") room.broadcast("world", { v: PROTOCOL_VERSION, type: "world", reload: e.reload });
    else if (e.kind === "notice") room.broadcast("notice", { v: PROTOCOL_VERSION, type: "notice", level: e.level, text: e.text.slice(0, 4000), code: e.level === "warn" ? "world-update-failed" : "world-updated" });
  });
  setRoomDeps({
    store,
    snapshotEvery: config.snapshotEvery,
    reconnectSeconds: config.reconnectSeconds,
    buddies: opts.agents ? opts.agents(store) : (opts.buddies ?? stubBuddyFactory),
    rate: opts.rate ?? { perSecond: WS_LIMITS.partyPerSecond, burst: WS_LIMITS.partyBurst },
    chatRate: opts.chatRate ?? { perSecond: 0.5, burst: 3 },
    joinRate: opts.joinRate ?? { perSecond: 0.2, burst: 10 },
    games,
    defaultWorld,
    // T-26: a party's own game opens its own web build (with every change), not the image's.
    ...(opts.live ? { gameWeb: (partyId: string) => opts.live!.webPath(partyId) } : {}),
    publicUrl: config.publicUrl,
    // T-38: a Roblox game is played in Roblox Studio or a published place: no live world here.
    noLiveWorld: (slug) => (/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(slug) && isRobloxGame(join(config.gamesDir, slug)) ? NO_LIVE_WORLD : undefined),
  });

  const pending = new Map<string, Promise<PartyRoom | undefined>>();
  async function ensureRoom(partyId: string): Promise<PartyRoom | undefined> {
    const local = matchMaker.getLocalRoomById(partyId) as PartyRoom | undefined;
    if (local) return local;
    if (!store.hasParty(partyId)) return undefined;
    let p = pending.get(partyId);
    if (!p) {
      p = matchMaker
        .createRoom(ROOM_NAME, internalCreateOptions(partyId))
        .then(() => matchMaker.getLocalRoomById(partyId) as PartyRoom | undefined)
        .finally(() => pending.delete(partyId));
      pending.set(partyId, p);
    }
    return p;
  }

  // T-27: accounts share the party database.
  const accounts = createAccounts({
    config,
    store,
    loadedRoom: (id) => matchMaker.getLocalRoomById(id) as PartyRoom | undefined,
    lastPlayed: opts.lastPlayed,
  });

  const trustedProxy = parseTrustedProxy(process.env.TRUSTED_PROXY);
  // T-29: the gallery, on the same database; who made a game comes from its parties.
  const boardOf = (partyId: string) =>
    (matchMaker.getLocalRoomById(partyId) as PartyRoom | undefined)?.party.state ?? Party.restore(store, partyId, config.snapshotEvery)?.state;
  const gallery = opts.gameStore
    ? createGallery({
        sqlite: store.sqlite as unknown as GalleryDeps["sqlite"],
        games: opts.gameStore,
        auth: {
          accountFor: (req) => accounts.accountFor(req),
          requireAccount: (req, res) => accounts.requireAccount(req, res),
          seatsOf: (accountId) => accounts.store.membersOf(accountId).map((m) => ({ partyId: m.partyId, memberId: m.memberId, role: m.role as "host" | "member" })),
          hostAccounts: (partyIds) => [...new Set(partyIds.flatMap((p) => accounts.store.hostAccountsOf(p)))],
        },
        parties: {
          seatToken: (partyId, token) => store.hasParty(partyId) && (store.isHostToken(partyId, token) || store.memberForToken(partyId, token) !== undefined),
          ticketParty: (ticket) => store.ticketParty(ticket),
          memberName(partyIds, memberId) {
            for (const p of partyIds) {
              const m = store.hasParty(p) ? boardOf(p)?.members.find((x) => x.id === memberId) : undefined;
              if (m) return m.name;
            }
            return undefined;
          },
        },
        playDir: config.playDir,
        clientKey: (req) => clientAddress(req, trustedProxy),
        playtestsDir: join(config.gamesDir, "..", "playtests"),
        webDir: config.webDir ? resolve(config.webDir) : undefined,
        publicUrl: config.publicUrl,
        // T-31's checks and reports (safety is made below; these run per request).
        checks: { run: (i) => safety.checks.run({ ...i, publisherId: i.publisherId ?? "" }) },
        report: (req, res, slug) => safety.report(req, res, slug),
        // T-31b: viewers' content levels, admin unpublish through the audited path, build-hash alerts.
        viewerLevel: (req) => safety.viewerLevel(req),
        moderate: (actorId, action, slug, note) => safety.moderate(actorId, action, slug, note),
        alert: (slug, version, note) => safety.alert(slug, `${version}: ${note}`),
        // T-30: the game page's Remix button opens the remix page at the published version.
        remixUrl: opts.remix ? (slug, version) => `/remix/${encodeURIComponent(slug)}?version=${encodeURIComponent(version)}` : undefined,
        // T-45: desktop builds of Godot games (a version with a project.godot).
        desktopLinks: opts.desktop
          ? (slug, version, k) => {
              try {
                opts.gameStore!.read(slug, "project.godot", version);
              } catch {
                return undefined;
              }
              return desktopLinks(slug, version, k);
            }
          : undefined,
        ...opts.gallery,
      })
    : undefined;
  // T-30: "is this game published" = the gallery's live published version (not unpublished, not hidden).
  // T-30b: with the time the live version was published, so "start from their world" never takes a later save.
  const published: PublishedLookup | undefined =
    opts.remix?.published ??
    (gallery
      ? (id) => {
          const p = gallery.published(id);
          if (!p) return undefined;
          // The first time this version was published: a republish after a gap must not admit saves from the gap.
          const at = gallery.store.get(id)?.versions.find((v) => v.version === p.version)?.at;
          return typeof at === "number" ? { ...p, publishedAt: at } : p;
        }
      : undefined);
  // T-31: publish safety shares the party database and the accounts.
  // Moderation hides and unpublishes through the gallery (T-29) unless a test brings its own.
  const safety = createSafetyFor({
    config,
    store,
    accounts,
    gallery: opts.moderation?.gallery ?? gallery?.control,
    describe: opts.moderation?.describe ?? (gallery ? (id) => gallery.control.describe(id) : undefined),
    // T-31b: reports are grouped by device and network, and new accounts that never played don't count.
    clientAddress: (req) => clientAddress(req, trustedProxy),
    canSee: gallery ? (req, gameId) => gallery.viewable(req, gameId) : undefined,
    reporter: (accountId) => {
      const a = accounts.store.account(accountId);
      if (!a) return undefined;
      const joined = accounts.store.membersOf(accountId).filter((m) => m.role !== "host");
      return { createdAt: a.createdAt, playedWith: [...new Set(joined.flatMap((m) => accounts.store.hostAccountsOf(m.partyId)))] };
    },
  });

  // T-32a: call-out screenshots: quota, upload budget, TTL sweep (at boot and hourly).
  const shots = new ShotKeeper({ store, root: join(config.gamesDir, "..", "callouts"), ...opts.shots });
  const sweepShots = () => {
    try {
      const gone = shots.sweep();
      if (gone.length) console.log(`[buildparty] call-out screenshots: ${gone.length} expired file(s) deleted`);
    } catch (e) {
      console.error("[buildparty] call-out screenshot sweep", e);
    }
  };
  const sweepTimer = setInterval(sweepShots, 3600_000);
  sweepTimer.unref?.();

  // T-41: per client, per IPv6 /48 and for the whole server (T-32a follow-up).
  const createLimiter = new PartyCreateLimiter({ perClient: opts.createPerMinute, ...opts.partyCreate });
  // UI-2: room codes map to a live invite; a typed code is guessable (about 200 words), so lookups get their own
  // tight per-client limit (people type a code once or twice), loopback included.
  const roomCodes = new RoomCodes({
    inviteLive: (t) => store.checkInvite(t).ok,
    // A dead code (TTL, takeover, turned off) takes its invite with it.
    onDrop: (e) => void store.revokeInvite(e.partyId, e.inviteToken),
  });
  const codeLookup = { perClient: 10, perPrefix48: 30, global: 120, misses: 60, lockMs: 30_000, ...opts.codeLookup };
  const codeLimiter = new PartyCreateLimiter(codeLookup);
  const codeMisses = new RateLimiter(codeLookup.misses / 60, codeLookup.misses, Date.now, 1);
  // Past the miss budget every lookup pauses (hits too), so a flood of guesses cannot sort hits from misses.
  let codesLockedUntil = 0;

  const origin = (req: Request) => config.publicUrl ?? `${req.protocol}://${req.get("host")}`;
  const inviteUrl = (req: Request, token: string) => `${origin(req)}/join/${encodeURIComponent(token)}`;
  const bearer = (req: Request) => {
    const h = req.get("authorization") ?? "";
    return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  };
  const hostOnly = (req: Request, res: Response): string | undefined => {
    const partyId = String(req.params.id);
    if (!store.hasParty(partyId)) {
      res.status(404).json({ error: "no such party" });
      return undefined;
    }
    if (!store.isHostToken(partyId, bearer(req))) {
      res.status(403).json({ error: "host token required" });
      return undefined;
    }
    return partyId;
  };

  // 4000-character protocol texts can be ~12 KB in UTF-8; the default cap is 4 KB.
  const transport = new WebSocketTransport({ maxPayload: MAX_WS_PAYLOAD });
  // T-22: /play/:partyId goes to the party's game server, before Colyseus sees it.
  const httpServer = (transport as WebSocketTransport & { server?: import("node:http").Server }).server;
  // T-41: without the HTTP server there is nothing to guard: refuse to start rather than run unlimited.
  if (!httpServer) throw new Error("T-41: the WebSocket transport has no HTTP server to put the request guard on");
  let offPlayRevoke: (() => void) | undefined;
  if (games && httpServer) {
    const g = games;
    const proxy = attachPlayProxy(httpServer, {
      target: (id) => g.target(id),
      opened: (id) => g.playerOpened(id),
      closed: (id) => g.playerClosed(id),
      // T-32a: only a member's signed ticket for this party gets a slot; failures are limited per client.
      // The member it seats: connections are capped per member, however many tickets they hold.
      // T-24e: a new connection needs an unexpired ticket (two minutes); the revoke recheck
      // (ctx.recheck) looks past expiry, so only a revoked token closes a seat already in.
      authorize: (partyId, ticket, _req, ctx) => store.worldSeat(partyId, ticket, { ignoreExpiry: ctx?.recheck === true }) ?? false,
      clientKey: (req) => addressKey(clientAddress(expressLike(req), trustedProxy)),
      // T-41: per-connection message size and rate caps (client to game server).
      messages: { maxBytes: WS_LIMITS.playMaxMessage, perSecond: WS_LIMITS.playPerSecond, burst: WS_LIMITS.playBurst, ...opts.playMessages },
    });
    // T-32a: a revoked token (device signed out, evicted, claimed) closes the world connections its tickets opened.
    offPlayRevoke = store.onRevoke((partyId) => proxy.recheck(partyId));
  }

  // T-41: one guard in front of every HTTP route (Express and Colyseus's /matchmake)
  // and every WebSocket upgrade: per client and per account limits by route class,
  // body caps, slow-client deadlines. Refusals are counted in /metrics once T-39 mounts.
  let refused: ((cls: string, status: number) => void) | undefined;
  const guard = new RequestGuard({
    clientAddress: (req) => clientAddress(expressLike(req), trustedProxy),
    accountId: (req) => accounts.accountFor(expressLike(req))?.id,
    limits: opts.limits,
    limitLoopback: opts.limitLoopback,
    onRefuse: (cls, status) => refused?.(cls, status),
  });
  const detachGuard = guard.attach(httpServer, opts.timeouts);

  // T-26d: Colyseus puts its CORS headers on EVERY response of this server and answers every OPTIONS
  // itself: by default the request's own Origin reflected plus Allow-Credentials: true, which lets any
  // origin (a sandboxed game build is origin "null") read the API's answers with the browser's cookies.
  // The web client is same-origin and needs none of it: any origin may read only what needs no
  // credentials (what curl gets anyway), never reflected, never with credentials. The game-token header
  // is allowed for the sandboxed worlds' patch downloads.
  matchMaker.controller.DEFAULT_CORS_HEADERS = {
    "Access-Control-Allow-Headers": "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-BP-Game-Token",
    "Access-Control-Allow-Methods": "GET,HEAD,PUT,PATCH,POST,DELETE",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Max-Age": "600",
  } as typeof matchMaker.controller.DEFAULT_CORS_HEADERS; // no Allow-Credentials at all
  matchMaker.controller.getCorsHeaders = () => ({});

  const server = new Server({
    transport,
    greet: false,
    gracefullyShutdown: false,
    express: (app) => {
      const obs = mountObs(app as never, { store, config, games, live: opts.live, room: (id) => matchMaker.getLocalRoomById(id) as PartyRoom | undefined, accountFor: (req: Request) => accounts.accountFor(req), workers: () => workersMode(process.env) }); // T-39: request ids, JSON logs, /metrics, /api/admin/health, ErrorReporter (server/obs)
      const refusals = obs.registry.counter("bp_http_refused_total", "Requests the T-41 guard refused, by route class and status", ["class", "status"]);
      refused = (cls, status) => refusals.inc({ class: cls, status: String(status) });
      // T-21: call-outs carry a screenshot, so they have their own body limit (before the 16 KB parser).
      mountCallouts(app, { store, gamesDir: config.gamesDir, ensureRoom, rate: opts.calloutRate, shots });
      // T-52b: bring your own assets (raw bytes, own body limit, before the 16 KB parser).
      mountUploads(app, {
        store,
        gamesDir: config.gamesDir,
        gameStore: opts.gameStore,
        board: (partyId) => {
          const b = store.hasParty(partyId) ? boardOf(partyId) : undefined;
          if (!b) return undefined;
          return { gameSlug: b.party.gameSlug, name: (id) => b.members.find((m) => m.id === (id === "host" ? b.party.hostId : id))?.name };
        },
      });
      // UI-8: the asset browser (free library, keyword search, pin to the Board, change tasks).
      mountLibrary(app, { store, ensureRoom, publicUrl: config.publicUrl, ...(opts.library ? { library: opts.library } : {}) });
      if (opts.gameStore) {
        const g = opts.gameStore;
        mountExport(app, {
          store,
          games: g,
          ensureRoom,
          allow: gallery ? (id, req) => gallery.allowExport(id, req) : undefined,
          publicRecipe: (_path, body) => scrubFile(body),
          creditLive: published ? (l) => linkLive(g, l, published) : undefined,
        });
        if (opts.desktop) {
          mountDesktop(app, {
            store,
            games: g,
            ensureRoom,
            allow: gallery ? (id, req) => gallery.allowExport(id, req) : undefined,
            exporter: opts.desktop.exporter,
            buildsDir: opts.desktop.buildsDir ?? join(config.gamesDir, "..", "desktop-builds"),
            log: (l) => console.log(`[buildparty] ${l}`),
          });
        }
      }
      app.use(express.json({ limit: "16kb" }));
      // T-20b: patch files for the worlds' Reload addon, members only.
      if (opts.live) {
        app.use(
          opts.live.patchRouter({
            isMember: (partyId, token) => store.isSeat(partyId, token),
          }) as unknown as express.RequestHandler,
        );
        // T-26: each party's own game on the web, at every base build it runs.
        app.use(opts.live.webRouter() as unknown as express.RequestHandler);
      }

      app.use("/auth", accounts.router as unknown as express.RequestHandler);
      app.use("/safety", safety.router as unknown as express.RequestHandler);
      mountBudget(app as never, { store, ensureRoom, models: config.models }); // T-32b: the host's budget meter, /parties/:id/budget
      // T-30b: freeze the published version's world save when a game is published (before the gallery answers the route).
      if (gallery && opts.gameStore && opts.remix?.worlds && published) mountPublishFreeze(app, { games: opts.gameStore, published, worlds: opts.remix.worlds });
      if (gallery) app.use(gallery.router as unknown as express.RequestHandler);

      app.get("/health", (_req, res) => {
        // T-44: Fly's health check gates traffic; a draining server says no.
        if (draining) return void res.status(503).json({ ok: false, draining: true });
        res.json({ ok: true, protocol: PROTOCOL_VERSION, parties: store.partyIds().length });
      });

      // POST /parties, and T-30's remix (same limit, same answer).
      // T-32a: per client; behind Fly the forwarded address counts only from TRUSTED_PROXY.
      const allowCreate = (req: Request) => createLimiter.take(clientAddress(req, trustedProxy));
      const TOO_MANY = { status: 429, json: { error: "too many parties, try again in a minute" } };
      // The remix route takes its slot from the limiter before it makes anything (limited: false here).
      const newParty = async (req: Request, input: unknown, limited = true): Promise<{ status: number; json: Record<string, unknown> }> => {
        if (limited && !allowCreate(req)) return TOO_MANY;
        const body = CreateBody.safeParse(input ?? {});
        if (!body.success) return { status: 400, json: { error: z.prettifyError(body.error) } };
        const created = Party.create(store, { inviteTtlSeconds: config.inviteTtlSeconds || undefined, ...body.data }, config.snapshotEvery);
        if ("error" in created) return { status: 400, json: { error: created.error.message } };
        await ensureRoom(created.party.id);
        return {
          status: 201,
          json: {
            partyId: created.party.id,
            inviteUrl: inviteUrl(req, created.inviteToken),
            inviteToken: created.inviteToken,
            inviteExpiresAt: created.inviteExpiresAt,
            hostToken: created.hostToken,
            hostMemberId: created.hostMemberId,
            maxMembers: MAX_MEMBERS,
          },
        };
      };

      app.post("/parties", async (req, res) => {
        const r = await newParty(req, req.body);
        res.status(r.status).json(r.json);
      });

      // T-32a: a signed /play ticket, bound to the bearer token (revoking that token voids it).
      // Only a real member or host token gets one (a ticket cannot renew itself or open API routes).
      app.post("/parties/:id/ticket", async (req, res) => {
        const partyId = String(req.params.id);
        if (!store.hasParty(partyId)) return void res.status(404).json({ error: "no such party" });
        const token = bearer(req);
        const seat = isTicket(token) ? undefined : store.seatOf(partyId, token);
        if (!seat) return void res.status(401).json({ error: "member or host token required" });
        const memberId = seat.host ? (await ensureRoom(partyId))?.party.state.party.hostId : seat.memberId;
        if (!memberId) return void res.status(404).json({ error: "no such party" });
        // ?use=build: a play-link ticket (the party's builds); default: a world seat.
        const use = req.query.use === "build" ? "build" : "world";
        // T-24e: a world seat ticket lasts two minutes: the client fetches one before every join and retry.
        const t = store.issueTicket(partyId, memberId, token, use === "world" ? WORLD_TICKET_TTL_SECONDS : undefined, use);
        res.set("cache-control", "no-store");
        res.status(201).json({ ticket: t.ticket, memberId, expiresAt: t.expiresAt, use });
      });

      if (opts.gameStore && opts.remix && published) {
        mountRemix(app, {
          store,
          games: opts.gameStore,
          published,
          worlds: opts.remix.worlds,
          ensureRoom,
          allowCreate,
          newParty: (req, body) => newParty(req, body, false),
        });
      }

      app.get("/invite/:token", async (req, res) => {
        const check = store.checkInvite(String(req.params.token));
        if (!check.ok) return void res.status(check.reason === "unknown" ? 404 : 410).json({ error: `invite ${check.reason}` });
        const room = await ensureRoom(check.partyId);
        if (!room) return void res.status(404).json({ error: "party is gone" });
        const s = room.party.state;
        const host = s.members.find((m) => m.id === s.party.hostId);
        res.json({
          partyId: check.partyId,
          roomName: ROOM_NAME,
          hostName: host?.name ?? "Host",
          phase: s.party.phase,
          mode: s.party.mode,
          members: s.members.length,
          maxMembers: MAX_MEMBERS,
          full: s.members.length >= MAX_MEMBERS,
          expiresAt: check.expiresAt,
        });
      });

      // UI-2: the party's room code. Only the host makes one (it is a new invite); members may read it.
      app.post("/parties/:id/code", (req, res) => {
        const partyId = String(req.params.id);
        if (!store.hasParty(partyId)) return void res.status(404).json({ error: "no such party" });
        const token = bearer(req);
        const seat = token && !isTicket(token) ? store.seatOf(partyId, token) : undefined;
        if (!seat) return void res.status(401).json({ error: "member or host token required" });
        res.set("cache-control", "no-store");
        // Only an explicit {enable: true} from the host brings a turned-off code back; refreshes do not.
        if (seat.host && req.body?.enable === true) roomCodes.enable(partyId);
        if (roomCodes.isOff(partyId)) return void res.status(404).json({ error: "room code is off", code: null, off: true });
        let entry = roomCodes.current(partyId);
        // A renewed code renews its invite, so the code never outlives what it opens (current() checked it is live).
        if (entry) store.renewInvite(partyId, entry.inviteToken, ROOM_CODE_INVITE_TTL_S);
        if (!entry && seat.host) {
          // Its own invite, made only once a word is free, living a little longer than the code.
          entry = roomCodes.issue(partyId, () => {
            const inviteToken = newToken();
            store.createInvite(partyId, inviteToken, ROOM_CODE_INVITE_TTL_S);
            return inviteToken;
          });
          if (!entry) return void res.status(503).json({ error: "no room code free right now; share the link" });
        }
        if (!entry) return void res.status(404).json({ error: "no room code yet", code: null, off: false });
        res.json({ code: entry.code, off: false });
      });

      app.delete("/parties/:id/code", (req, res) => {
        const partyId = hostOnly(req, res);
        if (!partyId) return;
        // remove() revokes the invite (onDrop) and keeps the code off until the host sends {enable: true}.
        roomCodes.remove(partyId);
        res.status(204).end();
      });

      app.get("/code/:code", async (req, res) => {
        res.set("cache-control", "no-store");
        const tooMany = () => {
          res.set("retry-after", "30");
          res.status(429).json({ error: "too many room codes tried, wait a moment" });
        };
        if (Date.now() < codesLockedUntil || !codeLimiter.take(clientAddress(req, trustedProxy))) return tooMany();
        const code = normaliseCode(String(req.params.code));
        if (!code) return void res.status(400).json({ error: "a room code is 4 letters" });
        const entry = roomCodes.lookup(code);
        const room = entry ? await ensureRoom(entry.partyId) : undefined;
        if (!entry || !room) {
          // Guessing shows up as misses: past the server-wide budget, every lookup pauses for 30 s.
          if (!codeMisses.take("all")) {
            codesLockedUntil = Date.now() + codeLookup.lockMs;
            return tooMany();
          }
          return void res.status(404).json({ error: "no party with that code" });
        }
        const s = room.party.state;
        const host = s.members.find((m) => m.id === s.party.hostId);
        res.json({
          partyId: entry.partyId,
          inviteToken: entry.inviteToken,
          hostName: host?.name ?? "Host",
          members: s.members.length,
          maxMembers: MAX_MEMBERS,
          full: s.members.length >= MAX_MEMBERS,
        });
      });

      app.post("/parties/:id/invites", (req, res) => {
        const partyId = hostOnly(req, res);
        if (!partyId) return;
        const body = InviteBody.safeParse(req.body ?? {});
        if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
        const token = newToken();
        const info = store.createInvite(partyId, token, body.data.ttlSeconds);
        res.status(201).json({ inviteToken: token, inviteUrl: inviteUrl(req, token), expiresAt: info.expiresAt });
      });

      app.delete("/parties/:id/invites/:token", (req, res) => {
        const partyId = hostOnly(req, res);
        if (!partyId) return;
        if (!store.revokeInvite(partyId, String(req.params.token))) return void res.status(404).json({ error: "not a live invite of this party" });
        res.status(204).end();
      });

      app.get("/parties/:id", async (req, res) => {
        const room = await ensureRoom(String(req.params.id));
        if (!room) return void res.status(404).json({ error: "no such party" });
        const s = room.party.state;
        res.json({ partyId: s.party.id, roomName: ROOM_NAME, phase: s.party.phase, members: s.members.length, maxMembers: MAX_MEMBERS });
      });

      // T-22: the party's game world. Anyone may read the status (no token);
      // the host starts, stops and reads logs.
      app.get("/parties/:id/game", (req, res) => {
        const partyId = String(req.params.id);
        if (!store.hasParty(partyId)) return void res.status(404).json({ error: "no such party" });
        res.json({ partyId, enabled: !!games, ...publicGame(games?.view(partyId)) });
      });

      app.post("/parties/:id/game", async (req, res) => {
        const partyId = hostOnly(req, res);
        if (!partyId) return;
        if (!games) return void res.status(503).json({ error: "game worlds are off on this server" });
        const body = GameBody.safeParse(req.body ?? {});
        if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
        const room = await ensureRoom(partyId);
        const gameSlug = body.data.gameSlug ?? room?.party.state.party.gameSlug ?? defaultWorld;
        try {
          const r = await games.start({ partyId, gameSlug, version: body.data.version ?? "main" });
          res.status(201).json({ partyId, ...r, ...publicGame(games.view(partyId)) });
        } catch (e) {
          res.status(409).json({ error: (e as Error).message });
        }
      });

      app.delete("/parties/:id/game", async (req, res) => {
        const partyId = hostOnly(req, res);
        if (!partyId) return;
        await games?.stop(partyId, "stopped by the host");
        res.status(204).end();
      });

      app.get("/parties/:id/game/logs", (req, res) => {
        const partyId = hostOnly(req, res);
        if (!partyId) return;
        const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
        res.json({ partyId, lines: games?.logs(partyId, limit) ?? [] });
      });

      // T-22: each world's Web export, for the "Join world" button.
      app.use("/worlds/:slug", (req, res) => {
        const slug = String(req.params.slug);
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(slug)) return void res.status(404).end();
        // T-26d: a world page holds the member's world ticket: it runs sandboxed (opaque origin) like every build.
        res.set(BUILD_HEADERS);
        express.static(join(worldsDir, slug, "web"))(req, res, () => void res.status(404).end());
      });

      opts.routes?.(app, store);

      // /play alone is the old way in; the games friends published are in the gallery (T-29).
      app.get(["/play", "/play/"], (_req, res) => void res.redirect(302, "/gallery"));
      // T-29: a game in the gallery is played by strangers, so its party builds
      // (/play/<slug>/ and /play/<slug>--v<n>/) never run with the site's origin either.
      // T-31b: and they follow the gallery's view rule (canView): private, link without
      // its key, hidden, unpublished, taken down or above the viewer's level are 404/403;
      // strangers get the frozen, hash-checked build of a published version, the party its own folder.
      // With a gallery, gallery.play answers every /play request itself (the static
      // handler below then only runs on servers without a gallery).
      if (gallery) app.use("/play", gallery.play);
      // A party's build (T-15). Plain files; nothing here is secret (the party's own game).
      // T-32a: without a gallery the member's play-link ticket segment is just dropped.
      app.use("/play", (req, res, next) => {
        // T-26d: party builds never run with the site's origin, with or without a gallery.
        res.set(BUILD_HEADERS);
        const q = req.url.indexOf("?");
        const path = q >= 0 ? req.url.slice(0, q) : req.url;
        const split = splitPlayTicket(path.split("/").slice(1));
        if (split.ticket) req.url = "/" + split.segments.join("/") + (q >= 0 ? req.url.slice(q) : "");
        next();
      });
      app.use("/play", express.static(config.playDir, { index: "index.html" }));
      // An unknown play link is a 404, not the web app.
      app.use("/play", (_req, res) => void res.status(404).type("text/plain").send("No game here yet.\n"));

      // Style frames (T-25) for the Board's image cards: only that folder of a game, PNGs only.
      // T-32a: members only (a signed Board link) unless the gallery shows the game to this viewer.
      app.get("/game-files/:slug/.buildparty/style-frames/:file", (req, res) => {
        const slug = String(req.params.slug);
        const file = String(req.params.file);
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug) || !/^[A-Za-z0-9._-]+\.png$/.test(file) || file.startsWith(".")) {
          return void res.status(404).end();
        }
        // T-32a: a Board link (signed when the frame was made), or a game this viewer may see in the gallery.
        if (!store.tickets.checkForever(styleFramePath(slug, file), req.query.sig) && !gallery?.viewable(req as never, slug)) {
          return void res.status(404).end();
        }
        // A game an admin hid or took down shows nothing to anyone but its owner and admins (T-31b), Board links included.
        const listed = gallery?.store.get(slug);
        if (listed && (listed.hidden || listed.takenDownAt !== undefined) && !gallery!.viewable(req as never, slug)) return void res.status(404).end();
        const path = join(config.gamesDir, slug, ".buildparty", "style-frames", file);
        if (!existsSync(path)) return void res.status(404).end();
        res.sendFile(path, { dotfiles: "allow", headers: { "cache-control": "no-cache" } });
      });

      if (config.webDir) {
        const dir = resolve(config.webDir);
        app.use(express.static(dir));
        const index = join(dir, "index.html");
        app.use((req, res, next) => {
          if (req.method !== "GET" || !existsSync(index)) return next();
          res.sendFile(index);
        });
      }
    },
  });
  server.define(ROOM_NAME, PartyRoom);

  let closed = false;
  return {
    drain() {
      draining = true;
    },
    server,
    store,
    gallery,
    ensureRoom,
    safety,
    async listen() {
      await server.listen(config.port, config.host);
      sweepShots();
      // Restore every saved party so members can rejoin by id after a restart.
      for (const id of store.partyIds()) await ensureRoom(id);
      const addr = (server.transport as WebSocketTransport & { server?: { address(): unknown } }).server?.address?.();
      return typeof addr === "object" && addr && "port" in addr ? Number((addr as { port: number }).port) : config.port;
    },
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(sweepTimer);
      offPlayRevoke?.();
      detachGuard?.();
      await server.gracefullyShutdown(false);
      await games?.close();
      setRoomDeps(undefined);
      store.close();
    },
  };
}
