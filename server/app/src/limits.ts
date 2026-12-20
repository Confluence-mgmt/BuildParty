/**
 * T-41: one limiter in front of every HTTP route and WebSocket upgrade of the
 * party server.
 *
 * - `ROUTES` is the route inventory: every HTTP route the server answers, with
 *   its route class, who may call it and which task owns it.
 *   `docs/ops/routes.md` is generated from it (`npm run routes` in server/app)
 *   and `tests/routes-inventory.test.ts` fails when a route in the code has no
 *   entry here, or when the doc is stale.
 * - `RequestGuard` runs before Express and before Colyseus's own HTTP routes
 *   (`/matchmake/...`): per client (the trusted-proxy address of T-27b, IPv6
 *   per /64) and per account or member (session cookie or Bearer token) token
 *   buckets per route class (429 with Retry-After), a body cap per route
 *   (413 from Content-Length before a byte is read; bodies without a length are
 *   411), and a deadline for the whole body (408 for slow clients).
 * - WebSocket upgrades (party room and /play worlds) are limited per client
 *   (`ws` class) before the play proxy or Colyseus sees them.
 * - `PartyCreateLimiter`: POST /parties and remix per client, per IPv6 /48 and
 *   for the whole server (T-32a follow-up).
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { isIP } from "node:net";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { addressKey, RateLimiter } from "./ratelimit.ts";

/** Express's URL parser (MIT, already Express's own dependency); no types shipped. */
const parseurl = createRequire(import.meta.url)("parseurl") as (req: IncomingMessage) => { pathname: string | null } | undefined;

export const ROUTE_CLASSES = ["auth", "write", "read", "static", "upload", "admin", "ws"] as const;
export type RouteClass = (typeof ROUTE_CLASSES)[number];

export interface ClassLimit {
  /** Requests per minute per client address (sustained). */
  perMinute: number;
  /** Requests at once per client address. */
  burst: number;
  /** Per account or member, when the request names one (session cookie or Bearer token). */
  perAccount?: { perMinute: number; burst: number };
  /** Largest body (bytes) a route of this class takes unless the route says otherwise. */
  bodyBytes: number;
  /** The whole body must arrive within this many ms (slow clients get 408). */
  bodyTimeoutMs: number;
}

const KB = 1024;

/**
 * Defaults per route class [guess, tuned for 2 to 6 friends behind one home
 * address; a school or office NAT shares the address bucket, so per-address
 * numbers are generous and per-account numbers are the tighter ones].
 */
export const DEFAULT_LIMITS: Record<RouteClass, ClassLimit> = {
  // Passkey ceremonies, sign-out, claims, tickets, Colyseus seat reservations.
  auth: { perMinute: 60, burst: 30, perAccount: { perMinute: 30, burst: 15 }, bodyBytes: 64 * KB, bodyTimeoutMs: 15_000 },
  // Anything that changes state.
  write: { perMinute: 120, burst: 40, perAccount: { perMinute: 60, burst: 30 }, bodyBytes: 64 * KB, bodyTimeoutMs: 15_000 },
  // JSON reads.
  read: { perMinute: 600, burst: 200, perAccount: { perMinute: 600, burst: 200 }, bodyBytes: 16 * KB, bodyTimeoutMs: 10_000 },
  // Game builds, images, the web app (a Godot web build is a dozen files, the gallery many covers).
  static: { perMinute: 3000, burst: 600, bodyBytes: 16 * KB, bodyTimeoutMs: 10_000 },
  // Screenshots and thumbnails.
  upload: { perMinute: 20, burst: 8, perAccount: { perMinute: 12, burst: 6 }, bodyBytes: 2048 * KB, bodyTimeoutMs: 90_000 },
  // Admin pages and metrics.
  admin: { perMinute: 120, burst: 60, perAccount: { perMinute: 120, burst: 60 }, bodyBytes: 16 * KB, bodyTimeoutMs: 15_000 },
  // WebSocket upgrades (party room, /play worlds); messages are capped per connection elsewhere.
  ws: { perMinute: 60, burst: 30, perAccount: { perMinute: 60, burst: 30 }, bodyBytes: 0, bodyTimeoutMs: 10_000 },
};

/** Party creation (POST /parties, remix): per client, per IPv6 /48, whole server, per minute [guess]. */
export const DEFAULT_PARTY_CREATE = { perClient: 10, perPrefix48: 30, global: 120 };

/** Slow-client deadlines on the HTTP server itself (backstops to the per-request body deadline). */
export const SERVER_TIMEOUTS = { headersTimeoutMs: 20_000, requestTimeoutMs: 120_000, keepAliveTimeoutMs: 5_000 };

/** WebSocket message caps per connection. */
export const WS_LIMITS = {
  /** Party room (Colyseus): the transport's maxPayload. */
  partyMaxPayload: 32 * KB,
  /** Party room: messages per second and burst per connection (also per member, see room.ts). */
  partyPerSecond: 10,
  partyBurst: 20,
  /** /play world proxy: the biggest client message and messages per second per connection. */
  playMaxMessage: 64 * KB,
  playPerSecond: 120,
  playBurst: 240,
};

export type Auth = "public" | "member" | "host" | "account" | "admin" | "ticket" | "signed" | "game-token" | "csrf";

export interface RouteEntry {
  /** HTTP method, or USE for a prefix mount that answers every method (static files). */
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "USE";
  /** Express-style path: `:param` is one segment, a trailing `*` is the rest. */
  path: string;
  class: RouteClass;
  /** Who may call it (what the route checks). */
  auth: string;
  /** Overrides the class's body cap (bytes). */
  bodyBytes?: number;
  /** Task that owns the route. */
  owner: string;
  /** Where it is defined (repo path). */
  file: string;
}

const APP = "server/app/src/server.ts";
const AUTH = "server/auth/src/router.ts";
const GALLERY = "server/gallery/src/routes.ts";
const SAFETY = "server/safety/src/safety.ts";
const WORLDS = "server/worlds/src/routes.ts";

/** The route inventory. Order matters only for `classify` (first match wins). */
export const ROUTES: RouteEntry[] = [
  // Party server core (T-10, T-15, T-22, T-32a)
  { method: "GET", path: "/health", class: "read", auth: "public", owner: "T-10", file: APP },
  { method: "POST", path: "/parties", class: "write", auth: "public (party-create limit: client, /48, global)", owner: "T-10", file: APP },
  { method: "POST", path: "/parties/:id/ticket", class: "auth", auth: "member or host token", owner: "T-32a", file: APP },
  { method: "GET", path: "/invite/:token", class: "read", auth: "invite token in path", owner: "T-10", file: APP },
  { method: "POST", path: "/parties/:id/code", class: "write", auth: "host token makes the code, member token reads it", owner: "UI-2", file: APP },
  { method: "DELETE", path: "/parties/:id/code", class: "write", auth: "host token", owner: "UI-2", file: APP },
  { method: "GET", path: "/code/:code", class: "auth", auth: "public; room code in path (own limits per minute: 10 per client, 30 per /48, 120 server-wide; 60 misses server-wide, then all lookups pause 30 s)", owner: "UI-2", file: APP },
  { method: "POST", path: "/parties/:id/invites", class: "write", auth: "host token", owner: "T-10", file: APP },
  { method: "DELETE", path: "/parties/:id/invites/:token", class: "write", auth: "host token", owner: "T-10", file: APP },
  { method: "GET", path: "/parties/:id/game/logs", class: "read", auth: "host token", owner: "T-22", file: APP },
  { method: "GET", path: "/parties/:id/game", class: "read", auth: "public (status only)", owner: "T-22", file: APP },
  { method: "POST", path: "/parties/:id/game", class: "write", auth: "host token", owner: "T-22", file: APP },
  { method: "DELETE", path: "/parties/:id/game", class: "write", auth: "host token", owner: "T-22", file: APP },
  { method: "GET", path: "/parties/:id", class: "read", auth: "public (party id)", owner: "T-10", file: APP },
  { method: "GET", path: "/worlds/:slug/*", class: "static", auth: "public (built kits)", owner: "T-22", file: APP },
  { method: "GET", path: "/play", class: "static", auth: "public (redirect to /gallery)", owner: "T-29", file: APP },
  { method: "GET", path: "/play/*", class: "static", auth: "gallery view rule or play ticket (T-31b, T-32a)", owner: "T-15", file: APP },
  { method: "GET", path: "/game-files/:slug/.buildparty/style-frames/:file", class: "static", auth: "signed link or gallery viewer", owner: "T-25", file: APP },
  // Call-outs (T-21)
  { method: "POST", path: "/parties/:id/callouts", class: "upload", auth: "member or host token", bodyBytes: 1600 * KB, owner: "T-21", file: "server/app/src/callouts.ts" },
  { method: "GET", path: "/callout-shots/:id/:file", class: "static", auth: "signed link or member token", owner: "T-21", file: "server/app/src/callouts.ts" },
  // Bring your own assets (T-52b): raw GLB, PNG or OGG bytes, class C (private only)
  { method: "GET", path: "/parties/:id/assets/uploads", class: "read", auth: "member or host token", owner: "T-52b", file: "server/app/src/uploads.ts" },
  { method: "POST", path: "/parties/:id/assets/uploads", class: "upload", auth: "member or host token (1 per 5 s per member)", bodyBytes: 21 * 1024 * KB, owner: "T-52b", file: "server/app/src/uploads.ts" },
  // Asset browser (UI-8): the free library, keyword search only
  { method: "GET", path: "/parties/:id/library", class: "read", auth: "member or host token", owner: "UI-8", file: "server/app/src/library.ts" },
  { method: "GET", path: "/parties/:id/library/item", class: "read", auth: "member or host token", owner: "UI-8", file: "server/app/src/library.ts" },
  { method: "POST", path: "/parties/:id/library/pin", class: "write", auth: "member or host token (1 per s per member)", bodyBytes: 8 * KB, owner: "UI-8", file: "server/app/src/library.ts" },
  { method: "POST", path: "/parties/:id/library/change", class: "write", auth: "member or host token (1 per s per member)", bodyBytes: 8 * KB, owner: "UI-8", file: "server/app/src/library.ts" },
  { method: "GET", path: "/library/preview", class: "static", auth: "public (free CC0 and CC-BY library previews)", owner: "UI-8", file: "server/app/src/library.ts" },
  // Hot reload patches (T-20b)
  { method: "GET", path: "/patches/:partyId/:file", class: "static", auth: "game token or member token", owner: "T-20b", file: "server/app/src/live.ts" },
  { method: "GET", path: "/party-worlds/:partyId/:key/:base/:file", class: "static", auth: "128-bit party web key in path", owner: "T-26", file: "server/app/src/live.ts" },
  // Export (T-28)
  { method: "GET", path: "/games/:id/export", class: "read", auth: "the game's party or gallery rule (6/min per party)", owner: "T-28", file: "server/app/src/export.ts" },
  { method: "GET", path: "/games/:id/desktop/:platform", class: "read", auth: "the game's party or gallery rule (4 builds/min, one build at a time)", owner: "T-45", file: "server/app/src/desktop.ts" },
  // Remix (T-30)
  { method: "GET", path: "/games/:id/remix-info", class: "read", auth: "public (published games)", owner: "T-30", file: "server/app/src/remix.ts" },
  { method: "POST", path: "/games/:id/remix", class: "write", auth: "public (party-create limit)", owner: "T-30", file: "server/app/src/remix.ts" },
  { method: "GET", path: "/parties/:id/remix", class: "read", auth: "public (party id)", owner: "T-30", file: "server/app/src/remix.ts" },
  // Budget (T-32b)
  { method: "GET", path: "/parties/:id/budget", class: "read", auth: "host token", owner: "T-32b", file: "server/budget/src/routes.ts" },
  { method: "POST", path: "/parties/:id/budget/asks/:askId", class: "write", auth: "host token", owner: "T-32b", file: "server/budget/src/routes.ts" },
  { method: "POST", path: "/parties/:id/budget", class: "write", auth: "host token", owner: "T-32b", file: "server/budget/src/routes.ts" },
  // Worlds (T-24)
  { method: "GET", path: "/parties/:id/worlds", class: "read", auth: "member or host token", owner: "T-24", file: WORLDS },
  { method: "GET", path: "/parties/:id/worlds/:worldId/saves", class: "read", auth: "member or host token", owner: "T-24", file: WORLDS },
  { method: "GET", path: "/parties/:id/worlds/:worldId/thumbnail.png", class: "static", auth: "member or host token", owner: "T-24", file: WORLDS },
  { method: "PUT", path: "/parties/:id/worlds/:worldId/thumbnail", class: "upload", auth: "member or host token", bodyBytes: 512 * KB, owner: "T-24", file: WORLDS },
  { method: "POST", path: "/parties/:id/worlds/:worldId/continue", class: "write", auth: "member or host token", owner: "T-24", file: WORLDS },
  { method: "POST", path: "/parties/:id/worlds/:worldId/restore", class: "write", auth: "host token", bodyBytes: 1 * KB, owner: "T-24", file: WORLDS },
  // Accounts (T-27), mounted at /auth
  { method: "GET", path: "/auth/me/games", class: "read", auth: "account", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/me/games/:partyId/continue", class: "auth", auth: "account + CSRF", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/me/devices", class: "read", auth: "account", owner: "T-32a", file: AUTH },
  { method: "DELETE", path: "/auth/me/devices/:id", class: "auth", auth: "account + CSRF", owner: "T-32a", file: AUTH },
  { method: "GET", path: "/auth/me", class: "read", auth: "public (signed-in state)", owner: "T-27", file: AUTH },
  { method: "PATCH", path: "/auth/me", class: "write", auth: "account + CSRF", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/providers", class: "read", auth: "public", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/passkey/register/options", class: "auth", auth: "public + same-origin JSON (300/min per person)", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/passkey/register/verify", class: "auth", auth: "public + same-origin JSON", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/passkey/login/options", class: "auth", auth: "public + same-origin JSON (300/min per person)", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/passkey/login/verify", class: "auth", auth: "public + same-origin JSON", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/passkeys", class: "read", auth: "account", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/logout", class: "auth", auth: "account + CSRF", owner: "T-27", file: AUTH },
  { method: "POST", path: "/auth/claim", class: "auth", auth: "account + CSRF + member or host token", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/avatar/:file", class: "static", auth: "public", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/admin/summary", class: "admin", auth: "admin account", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/oauth/:provider/start", class: "auth", auth: "public (off without Discord keys)", owner: "T-27", file: AUTH },
  { method: "GET", path: "/auth/oauth/:provider/callback", class: "auth", auth: "OAuth state cookie", owner: "T-27", file: AUTH },
  // Publish safety (T-31), mounted at /safety
  { method: "GET", path: "/safety/policy", class: "read", auth: "public", owner: "T-31", file: SAFETY },
  { method: "GET", path: "/safety/me/level", class: "read", auth: "public (account optional)", owner: "T-31", file: SAFETY },
  { method: "PUT", path: "/safety/me/level", class: "write", auth: "public (guest: this browser, same-site JSON; account: saved + CSRF)", owner: "T-31", file: SAFETY },
  { method: "GET", path: "/safety/levels/party/:partyId", class: "read", auth: "member or host token", owner: "T-31", file: SAFETY },
  { method: "PUT", path: "/safety/levels/party/:partyId", class: "write", auth: "host token", owner: "T-31", file: SAFETY },
  { method: "POST", path: "/safety/reports", class: "write", auth: "account + CSRF (own report limit)", owner: "T-31", file: SAFETY },
  { method: "GET", path: "/safety/admin/queue", class: "admin", auth: "admin account", owner: "T-31", file: SAFETY },
  { method: "GET", path: "/safety/admin/audit/verify", class: "admin", auth: "admin account", owner: "T-31", file: SAFETY },
  { method: "GET", path: "/safety/admin/audit", class: "admin", auth: "admin account", owner: "T-31", file: SAFETY },
  { method: "GET", path: "/safety/admin/bans", class: "admin", auth: "admin account", owner: "T-31", file: SAFETY },
  { method: "POST", path: "/safety/admin/games/:gameId/:action", class: "admin", auth: "admin account + CSRF", owner: "T-31", file: SAFETY },
  { method: "POST", path: "/safety/admin/accounts/:accountId/:action", class: "admin", auth: "admin account + CSRF", owner: "T-31", file: SAFETY },
  // Gallery (T-29)
  { method: "GET", path: "/api/gallery/mine", class: "read", auth: "account", owner: "T-29", file: GALLERY },
  { method: "POST", path: "/api/gallery/:slug/publish", class: "write", auth: "host account + CSRF", owner: "T-29", file: GALLERY },
  { method: "POST", path: "/api/gallery/:slug/visibility", class: "write", auth: "host account + CSRF", owner: "T-29", file: GALLERY },
  { method: "POST", path: "/api/gallery/:slug/unpublish", class: "write", auth: "host account or admin + CSRF", owner: "T-29", file: GALLERY },
  { method: "GET", path: "/api/gallery/:slug/recipe", class: "read", auth: "gallery view rule", owner: "T-29", file: GALLERY },
  { method: "POST", path: "/api/gallery/:slug/play", class: "write", auth: "public (gallery view rule; once per viewer per day)", owner: "T-29", file: GALLERY },
  { method: "POST", path: "/api/gallery/:slug/report", class: "write", auth: "account + CSRF (T-31)", owner: "T-29", file: GALLERY },
  { method: "GET", path: "/api/gallery/:slug", class: "read", auth: "gallery view rule", owner: "T-29", file: GALLERY },
  { method: "GET", path: "/api/gallery", class: "read", auth: "public", owner: "T-29", file: GALLERY },
  { method: "GET", path: "/gallery-files/*", class: "static", auth: "build key in path (sandboxed)", owner: "T-29", file: GALLERY },
  { method: "GET", path: "/gallery-covers/:slug/:file", class: "static", auth: "gallery view rule", owner: "T-29", file: GALLERY },
  { method: "GET", path: "/gallery/:slug", class: "static", auth: "public (meta tags only when viewable)", owner: "T-29", file: GALLERY },
  // Observability (T-39)
  { method: "GET", path: "/metrics", class: "admin", auth: "admin account or METRICS_TOKEN", owner: "T-39", file: "server/obs/src/mount.ts" },
  { method: "GET", path: "/api/admin/health", class: "admin", auth: "admin account", owner: "T-39", file: "server/obs/src/mount.ts" },
  // Colyseus's own HTTP routes (answered before Express)
  { method: "POST", path: "/matchmake/:method/:roomName", class: "auth", auth: "member, host or invite token (checked in onAuth)", owner: "T-10", file: "@colyseus/core" },
  { method: "GET", path: "/__healthcheck", class: "read", auth: "public", owner: "T-10", file: "@colyseus/core" },
  // Last: the web app (static files, SPA fallback) answers every other GET.
  { method: "GET", path: "/*", class: "static", auth: "public (web app, SPA fallback)", owner: "T-11", file: APP },
];

/** WebSocket endpoints and their per-connection caps (for the inventory). */
export const WS_ROUTES = [
  {
    path: "WS /<processId>/<roomId>?sessionId=",
    what: "party room (Colyseus)",
    auth: "seat reserved by /matchmake (member, host or invite token)",
    caps: `upgrade: ws class; ${WS_LIMITS.partyMaxPayload / KB} KB per message; ${WS_LIMITS.partyPerSecond}/s burst ${WS_LIMITS.partyBurst} per connection and per member; chat 0.5/s; flooding past the cap closes with 4429`,
    owner: "T-10",
  },
  {
    path: "WS /play/:partyId?ticket=",
    what: "game world proxy",
    auth: "signed world ticket (T-32a); 10 failures/min per client; 4 connections per member",
    caps: `upgrade: ws class; ${WS_LIMITS.playMaxMessage / KB} KB per client message (close 1009); ${WS_LIMITS.playPerSecond}/s burst ${WS_LIMITS.playBurst} per connection (close 1008)`,
    owner: "T-22",
  },
];

/** Party room client messages (protocol `ClientMessage`) and their extra limits. */
export const WS_MESSAGES: Record<string, string> = {
  join: "refused after joining (joining is the seat reservation)",
  "chat-to-buddy": "plus chat limit 0.5/s burst 3 per member (model calls)",
  vote: "room limit",
  "claim-lane": "room limit",
  "approve-plan": "room limit",
  ready: "room limit (UI-4)",
  "lock-plan": "room limit (UI-4)",
  "set-mode": "room limit",
  "start-phase": "room limit",
  playtest: "room limit",
  "realize-vote": "room limit",
  "reject-plan": "room limit",
  "skip-wait": "room limit",
  "join-world": "room limit",
  "playtest-start": "room limit",
  "playtest-end": "room limit",
  rollback: "room limit",
  "conflict-pick": "room limit (T-51b)",
  "conflict-undo": "room limit (T-51b)",
  "vote-done": "room limit (UI-3)",
  "vote-reveal": "room limit; host or leader only (UI-3)",
  "publish-roblox": "room limit (T-38)",
};

/** Express-style path to a RegExp (`:x` one segment, trailing `*` the rest). */
export function pathRegex(path: string): RegExp {
  let body = "";
  const parts = path.split("/").slice(1);
  parts.forEach((p, i) => {
    if (p === "*" && i === parts.length - 1) body += "(?:/.*)?";
    else if (p.startsWith(":")) body += "/[^/]+";
    else body += "/" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  // Case-insensitive, as Express routes are (no router sets caseSensitive).
  return new RegExp(`^${body || "/"}/?$`, "i");
}

const compiled = ROUTES.map((r) => ({ r, re: pathRegex(r.path) }));

/**
 * The path Express routes on, from Express's own parser (parseurl): the
 * absolute form's path, backslashes turned to `/` when the URL also has a
 * `#` or whitespace, dot segments kept (Express treats `..` as text, e.g. a
 * `:param` value). Calling parseurl itself keeps the guard in step with its
 * quirks.
 */
export function expressPath(url: string | undefined): string {
  try {
    const p = parseurl({ url: url ?? "/" } as IncomingMessage)?.pathname ?? "/";
    return p.startsWith("/") ? p : "/" + p;
  } catch {
    return "/";
  }
}

/** The path WHATWG URL parsing gives (dot segments resolved): what Colyseus's /matchmake router sees. */
export function whatwgPath(url: string | undefined): string {
  try {
    return new URL(url ?? "/", "http://x").pathname || "/";
  } catch {
    return "/";
  }
}

/**
 * Every reading of a request's path: Express's (parseurl), WHATWG's (what
 * Colyseus's handler re-matches on) and the raw text before `?` (what
 * Colyseus's dispatch matches on). The guard applies the strictest.
 */
export function requestPaths(url: string | undefined): string[] {
  const raw = (url ?? "/").split("?")[0]!;
  return [...new Set([expressPath(url), whatwgPath(url), raw.startsWith("/") ? raw : "/" + raw])];
}

/** The inventory entry a request falls under (first match), or undefined (no such route). */
export function findRoute(method: string, path: string): RouteEntry | undefined {
  const m = method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase();
  for (const { r, re } of compiled) {
    if (r.method !== "USE" && r.method !== m) continue;
    if (re.test(path)) return r;
  }
  return undefined;
}

/** The route class of a request. Paths no route answers: GET is static, anything else write. */
export function classify(method: string, path: string): RouteClass {
  const r = findRoute(method, path);
  if (r) return r.class;
  const m = method.toUpperCase();
  return m === "GET" || m === "HEAD" || m === "OPTIONS" ? "static" : "write";
}

/** True when `a` is stricter than `b`: a lower per-client rate, then a lower per-account rate. */
export function stricter(a: ClassLimit, b: ClassLimit): boolean {
  if (a.perMinute !== b.perMinute) return a.perMinute < b.perMinute;
  return (a.perAccount?.perMinute ?? Infinity) < (b.perAccount?.perMinute ?? Infinity);
}

function hashKey(prefix: string, v: string): string {
  return `${prefix}:${createHash("sha256").update(v).digest("base64url").slice(0, 22)}`;
}

function cookieValue(header: string | undefined, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

/**
 * The account or member a request speaks for: the signed-in account (session
 * cookie, resolved by `accountId`) or a Bearer token (member, host or ticket).
 * Unchecked tokens only make extra buckets; the per-address bucket still binds.
 */
export function accountKey(req: IncomingMessage, accountId?: (req: IncomingMessage) => string | undefined): string | undefined {
  if (cookieValue(req.headers.cookie, "bp_session")) {
    const id = accountId?.(req);
    if (id) return `a:${id}`;
  }
  const h = req.headers.authorization ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(Array.isArray(h) ? h[0]! : h)?.[1]?.trim();
  if (bearer) return hashKey("t", bearer);
  const game = req.headers["x-bp-game-token"];
  if (typeof game === "string" && game) return hashKey("g", game);
  return undefined;
}

/**
 * T-24e: an IPv6 /48 (a site; tunnel brokers hand them out free) holds 65,536
 * /64 clients. Each class also has a bucket per /48 at this many times the
 * per-client rate and burst, as party creation does.
 */
export const PREFIX48_FACTOR = 8;

/** Bucket set per class: address, IPv6 /48 and account limiters. */
class ClassBuckets {
  readonly byAddress: RateLimiter;
  readonly byPrefix48: RateLimiter;
  readonly byAccount?: RateLimiter;
  constructor(
    readonly limit: ClassLimit,
    now: () => number,
    maxKeys: number,
  ) {
    this.byAddress = new RateLimiter(limit.perMinute / 60, limit.burst, now, maxKeys);
    this.byPrefix48 = new RateLimiter((limit.perMinute * PREFIX48_FACTOR) / 60, limit.burst * PREFIX48_FACTOR, now, maxKeys);
    if (limit.perAccount) this.byAccount = new RateLimiter(limit.perAccount.perMinute / 60, limit.perAccount.burst, now, maxKeys);
  }
}

export interface GuardOptions {
  /** Client address of a raw request (trusted-proxy aware). */
  clientAddress(req: IncomingMessage): string;
  /** The signed-in account's id (session cookie), if any. */
  accountId?(req: IncomingMessage): string | undefined;
  /** Per-class overrides (tests). */
  limits?: Partial<Record<RouteClass, Partial<ClassLimit>>>;
  /** Most keys per limiter (default 10,000; the maps never grow past it). */
  maxKeys?: number;
  now?: () => number;
  /**
   * Rate-limit loopback clients too. T-24e: default true in production
   * (NODE_ENV=production: party game servers run party-written code on this
   * machine and could reach the app on 127.0.0.1), false elsewhere (dev, tests,
   * e2e browsers). Behind a proxy on the same host, set TRUSTED_PROXY=loopback
   * so the forwarded address counts instead. Body caps and deadlines apply to everyone.
   */
  limitLoopback?: boolean;
  /** T-24e: the environment that picks the loopback default (default process.env). */
  env?: { NODE_ENV?: string };
  /** Counts every refusal (T-39 metrics), by class and status. */
  onRefuse?(cls: RouteClass, status: number): void;
}

export interface Refusal {
  status: 408 | 411 | 413 | 429;
  error: string;
  retryAfter?: number;
}

/**
 * The guard: checks limits for one request. `check` is pure decision (tests);
 * `attach` installs it in front of an HTTP server's `request` and `upgrade`
 * events.
 */
export class RequestGuard {
  readonly limits: Record<RouteClass, ClassLimit>;
  private buckets: Record<RouteClass, ClassBuckets>;
  private readonly limitLoopback: boolean;
  /** T-24e: the production default keeps the image healthcheck exempt; an explicit limitLoopback does not. */
  private readonly exemptProbes: boolean;
  constructor(private o: GuardOptions) {
    this.limitLoopback = o.limitLoopback ?? (o.env ?? process.env).NODE_ENV === "production";
    this.exemptProbes = o.limitLoopback === undefined;
    const now = o.now ?? Date.now;
    const maxKeys = o.maxKeys ?? 10_000;
    this.limits = Object.fromEntries(ROUTE_CLASSES.map((c) => [c, { ...DEFAULT_LIMITS[c], ...o.limits?.[c] }])) as Record<RouteClass, ClassLimit>;
    this.buckets = Object.fromEntries(ROUTE_CLASSES.map((c) => [c, new ClassBuckets(this.limits[c], now, maxKeys)])) as Record<RouteClass, ClassBuckets>;
  }

  /** Keys held by the biggest limiter (tests: bounded maps). */
  get size(): number {
    return Math.max(...ROUTE_CLASSES.flatMap((c) => [this.buckets[c].byAddress.size, this.buckets[c].byPrefix48.size, this.buckets[c].byAccount?.size ?? 0]));
  }

  /** The refusal for this request, or undefined when it may go on. Spends tokens. */
  check(req: IncomingMessage, upgrade = false): Refusal | undefined {
    const { cls, cap } = upgrade ? { cls: "ws" as RouteClass, cap: 0 } : this.classOf(req);
    const limit = this.limits[cls];
    if (!upgrade) {
      const te = req.headers["transfer-encoding"];
      const len = req.headers["content-length"];
      if (te !== undefined && len === undefined) return this.refuse(cls, { status: 411, error: "send a Content-Length" });
      if (len !== undefined && Number(len) > cap) return this.refuse(cls, { status: 413, error: `body too large (at most ${cap} bytes here)` });
    }
    const b = this.buckets[cls];
    const per = (perMinute: number) => Math.max(1, Math.ceil(60 / perMinute));
    const address = this.o.clientAddress(req);
    if (isLoopback(address) && (!this.limitLoopback || (!upgrade && this.exemptProbes && isHealthProbe(req)))) return undefined;
    if (!b.byAddress.take(`${cls}:${addressKey(address)}`)) {
      return this.refuse(cls, { status: 429, error: "too many requests, slow down", retryAfter: per(limit.perMinute) });
    }
    // T-24e: the client's IPv6 /48 shares one bigger bucket (rotating /64s inside it buys nothing).
    const p48 = prefix48(address);
    if (p48 && !b.byPrefix48.take(`${cls}:${p48}`)) {
      return this.refuse(cls, { status: 429, error: "too many requests from your network, slow down", retryAfter: per(limit.perMinute * PREFIX48_FACTOR) });
    }
    const acct = b.byAccount ? accountKey(req, this.o.accountId) : undefined;
    if (acct && !b.byAccount!.take(`${cls}:${acct}`)) {
      return this.refuse(cls, { status: 429, error: "too many requests, slow down", retryAfter: per(limit.perAccount!.perMinute) });
    }
    return undefined;
  }

  /** Body deadline for a request that passed `check`. */
  bodyTimeout(req: IncomingMessage): number {
    return this.limits[this.classOf(req).cls].bodyTimeoutMs;
  }

  /**
   * The class and body cap of a request. Express and Colyseus read paths
   * differently (dot segments), so both readings are classified and the
   * stricter wins: the lower per-client rate, the smaller body cap.
   */
  classOf(req: IncomingMessage): { cls: RouteClass; cap: number } {
    const method = req.method ?? "GET";
    let best: { cls: RouteClass; cap: number } | undefined;
    for (const p of requestPaths(req.url)) {
      const route = findRoute(method, p);
      const cls = route?.class ?? classify(method, p);
      const cap = route?.bodyBytes ?? this.limits[cls].bodyBytes;
      if (!best) best = { cls, cap };
      else {
        if (stricter(this.limits[cls], this.limits[best.cls])) best.cls = cls;
        best.cap = Math.min(best.cap, cap);
      }
    }
    return best!;
  }

  private refuse(cls: RouteClass, r: Refusal): Refusal {
    this.o.onRefuse?.(cls, r.status);
    return r;
  }

  /**
   * Puts the guard in front of the server: every `request` and `upgrade`
   * event goes through it first (Express, Colyseus's /matchmake and the /play
   * proxy only see what it lets through). Sets the server's slow-client
   * timeouts too. Returns a detach function.
   */
  attach(server: Server, timeouts: Partial<typeof SERVER_TIMEOUTS> = {}): () => void {
    const t = { ...SERVER_TIMEOUTS, ...timeouts };
    server.headersTimeout = t.headersTimeoutMs;
    server.requestTimeout = t.requestTimeoutMs;
    server.keepAliveTimeout = t.keepAliveTimeoutMs;
    const original = server.emit;
    const guard = this;
    server.emit = function (this: Server, event: string, ...args: unknown[]) {
      if (event === "request") {
        const [req, res] = args as [IncomingMessage, ServerResponse];
        if (!guard.gate(req, res)) return true;
      } else if (event === "upgrade") {
        const [req, socket] = args as [IncomingMessage, Duplex];
        const r = guard.check(req, true);
        if (r) {
          writeRaw(socket, r);
          return true;
        }
      }
      return original.call(this, event, ...args);
    } as Server["emit"];
    return () => {
      server.emit = original;
    };
  }

  /** HTTP request gate: false when it answered (refused). Starts the body deadline. */
  gate(req: IncomingMessage, res: ServerResponse): boolean {
    const r = this.check(req);
    if (r) {
      // The body is not read: close the connection after the answer so it is not parsed as the next request.
      const body = JSON.stringify({ error: r.error });
      const headers: Record<string, string | number> = { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body), "cache-control": "no-store" };
      if (r.retryAfter) headers["retry-after"] = r.retryAfter;
      if (hasBody(req)) headers.connection = "close";
      res.writeHead(r.status, headers);
      res.end(body);
      if (hasBody(req)) res.on("finish", () => req.socket.destroySoon?.());
      return false;
    }
    if (hasBody(req)) {
      const ms = this.bodyTimeout(req);
      const timer = setTimeout(() => {
        if (req.complete) return;
        this.o.onRefuse?.(this.classOf(req).cls, 408);
        if (!res.headersSent) {
          const body = JSON.stringify({ error: "request body too slow" });
          res.writeHead(408, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body), connection: "close" });
          res.end(body, () => req.socket.destroy());
        } else req.socket.destroy();
      }, ms);
      timer.unref?.();
      const done = () => clearTimeout(timer);
      req.once("end", done);
      res.once("close", done);
      res.once("finish", done);
    }
    return true;
  }
}

/** 127.0.0.0/8 and ::1 (also IPv4-mapped). */
export function isLoopback(ip: string): boolean {
  const a = ip.trim().toLowerCase().replace(/^::ffff:/, "");
  return a === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a);
}

function hasBody(req: IncomingMessage): boolean {
  const len = req.headers["content-length"];
  return req.headers["transfer-encoding"] !== undefined || (len !== undefined && len !== "0");
}

function writeRaw(socket: Duplex, r: Refusal): void {
  const text = r.error;
  const reason = r.status === 429 ? "Too Many Requests" : "Refused";
  if (socket.writable) {
    socket.write(
      `HTTP/1.1 ${r.status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\n${r.retryAfter ? `Retry-After: ${r.retryAfter}\r\n` : ""}Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
    );
  }
  socket.destroy();
}

/**
 * T-24e: the image's own healthcheck (GET /health or Colyseus's
 * /__healthcheck from 127.0.0.1) stays exempt in production, so party game
 * code on the same machine cannot drain the loopback bucket and get the
 * container marked unhealthy. Exact paths only (no query, no spellings).
 */
function isHealthProbe(req: IncomingMessage): boolean {
  return (req.method === "GET" || req.method === "HEAD") && (req.url === "/health" || req.url === "/__healthcheck");
}

/**
 * IPv6 /48 of an address (a site's allocation: a /64 each is cheap to rotate
 * inside it), or undefined for IPv4 and IPv4-mapped addresses.
 */
export function prefix48(ip: string): string | undefined {
  const k = addressKey(ip);
  if (!k.endsWith("::/64")) return undefined;
  const groups = k.slice(0, -"::/64".length).split(":");
  return `${groups.slice(0, 3).join(":")}::/48`;
}

/**
 * T-41 (T-32a follow-up): party creation limited per client (address, IPv6
 * per /64), per IPv6 /48 and for the whole server, so a host with many
 * addresses cannot fill the database with parties.
 */
export class PartyCreateLimiter {
  private perClient: RateLimiter;
  private per48: RateLimiter;
  private global: RateLimiter;
  constructor(o: Partial<typeof DEFAULT_PARTY_CREATE> = {}, now: () => number = Date.now, maxKeys = 10_000) {
    const c = { ...DEFAULT_PARTY_CREATE };
    for (const k of Object.keys(c) as (keyof typeof c)[]) if (typeof o[k] === "number") c[k] = o[k]!;
    this.perClient = new RateLimiter(c.perClient / 60, c.perClient, now, maxKeys);
    this.per48 = new RateLimiter(c.perPrefix48 / 60, c.perPrefix48, now, maxKeys);
    this.global = new RateLimiter(c.global / 60, c.global, now, 1);
  }
  /** True when this address may create one more party now. */
  take(ip: string): boolean {
    if (!this.perClient.take(addressKey(ip))) return false;
    const p = prefix48(ip);
    if (p && !this.per48.take(p)) return false;
    return this.global.take("all");
  }
  get size(): number {
    return Math.max(this.perClient.size, this.per48.size);
  }
}

/** True for an address string Node understands (tests). */
export const isAddress = (s: string): boolean => isIP(s) !== 0;
