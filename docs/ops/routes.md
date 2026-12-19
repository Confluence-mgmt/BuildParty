# Route inventory

Generated from `server/app/src/limits.ts` by `npm run routes` (in `server/app`). Do not edit by hand:
`server/app/tests/routes-inventory.test.ts` fails when a route in the code has no entry there, or when this file is stale (T-41).

## How limits work

- One guard (`RequestGuard`) sits in front of the HTTP server: every request and WebSocket upgrade passes it before Express, Colyseus's `/matchmake` routes or the `/play` proxy see it.
- Each route has a class. Limits are token buckets per client address (the trusted-proxy address from T-27b; IPv6 per /64) and, where the request names one, per account (session cookie) or member (Bearer token). Past either: 429 with `Retry-After`.
- Body caps come from `Content-Length` before a byte is read: past the route's cap, 413. A body without a length (chunked) gets 411.
- Slow clients: the whole body must arrive within the class's deadline (408); the server also has a headers timeout and a request timeout.
- Paths no route answers: GET is `static`, anything else `write`.
- Refusals are counted in `/metrics` as `bp_http_refused_total{class,status}`.
- Route-specific limits that also apply (they stay where they are) are named in the Auth column.

## Route classes

| Class | Per client | Per account or member | Body cap | Body deadline |
|---|---|---|---|---|
| auth | 60/min, burst 30 | 30/min, burst 15 | 64 KB | 15 s |
| write | 120/min, burst 40 | 60/min, burst 30 | 64 KB | 15 s |
| read | 600/min, burst 200 | 600/min, burst 200 | 16 KB | 10 s |
| static | 3000/min, burst 600 | none | 16 KB | 10 s |
| upload | 20/min, burst 8 | 12/min, burst 6 | 2 MB | 90 s |
| admin | 120/min, burst 60 | 120/min, burst 60 | 16 KB | 15 s |
| ws | 60/min, burst 30 | 60/min, burst 30 | n/a | 10 s |

Party creation (`POST /parties`, `POST /games/:id/remix`) also has its own limit: 10/min per client, 30/min per IPv6 /48, 120/min for the whole server.

Server timeouts: headers 20 s, whole request 120 s, keep-alive 5 s.

Every limiter's key map is bounded (10,000 keys; idle keys are dropped first, then the oldest half).

## HTTP routes

| Method | Path | Class | Auth | Body cap | Owner | Defined in |
|---|---|---|---|---|---|---|
| GET | `/__healthcheck` | read | public | none read | T-10 | `@colyseus/core` |
| GET | `/*` | static | public (web app, SPA fallback) | none read | T-11 | `server/app/src/server.ts` |
| GET | `/api/admin/health` | admin | admin account | none read | T-39 | `server/obs/src/mount.ts` |
| GET | `/api/gallery` | read | public | none read | T-29 | `server/gallery/src/routes.ts` |
| GET | `/api/gallery/:slug` | read | gallery view rule | none read | T-29 | `server/gallery/src/routes.ts` |
| POST | `/api/gallery/:slug/play` | write | public (gallery view rule; once per viewer per day) | 64 KB | T-29 | `server/gallery/src/routes.ts` |
| POST | `/api/gallery/:slug/publish` | write | host account + CSRF | 64 KB | T-29 | `server/gallery/src/routes.ts` |
| GET | `/api/gallery/:slug/recipe` | read | gallery view rule | none read | T-29 | `server/gallery/src/routes.ts` |
| POST | `/api/gallery/:slug/report` | write | account + CSRF (T-31) | 64 KB | T-29 | `server/gallery/src/routes.ts` |
| POST | `/api/gallery/:slug/unpublish` | write | host account or admin + CSRF | 64 KB | T-29 | `server/gallery/src/routes.ts` |
| POST | `/api/gallery/:slug/visibility` | write | host account + CSRF | 64 KB | T-29 | `server/gallery/src/routes.ts` |
| GET | `/api/gallery/mine` | read | account | none read | T-29 | `server/gallery/src/routes.ts` |
| GET | `/auth/admin/summary` | admin | admin account | none read | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/avatar/:file` | static | public | none read | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/claim` | auth | account + CSRF + member or host token | 64 KB | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/logout` | auth | account + CSRF | 64 KB | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/me` | read | public (signed-in state) | none read | T-27 | `server/auth/src/router.ts` |
| PATCH | `/auth/me` | write | account + CSRF | 64 KB | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/me/devices` | read | account | none read | T-32a | `server/auth/src/router.ts` |
| DELETE | `/auth/me/devices/:id` | auth | account + CSRF | 64 KB | T-32a | `server/auth/src/router.ts` |
| GET | `/auth/me/games` | read | account | none read | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/me/games/:partyId/continue` | auth | account + CSRF | 64 KB | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/oauth/:provider/callback` | auth | OAuth state cookie | none read | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/oauth/:provider/start` | auth | public (off without Discord keys) | none read | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/passkey/login/options` | auth | public + same-origin JSON (300/min per person) | 64 KB | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/passkey/login/verify` | auth | public + same-origin JSON | 64 KB | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/passkey/register/options` | auth | public + same-origin JSON (300/min per person) | 64 KB | T-27 | `server/auth/src/router.ts` |
| POST | `/auth/passkey/register/verify` | auth | public + same-origin JSON | 64 KB | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/passkeys` | read | account | none read | T-27 | `server/auth/src/router.ts` |
| GET | `/auth/providers` | read | public | none read | T-27 | `server/auth/src/router.ts` |
| GET | `/callout-shots/:id/:file` | static | signed link or member token | none read | T-21 | `server/app/src/callouts.ts` |
| GET | `/code/:code` | auth | public; room code in path (own limits per minute: 10 per client, 30 per /48, 120 server-wide; 60 misses server-wide, then all lookups pause 30 s) | none read | UI-2 | `server/app/src/server.ts` |
| GET | `/gallery-covers/:slug/:file` | static | gallery view rule | none read | T-29 | `server/gallery/src/routes.ts` |
| GET | `/gallery-files/*` | static | build key in path (sandboxed) | none read | T-29 | `server/gallery/src/routes.ts` |
| GET | `/gallery/:slug` | static | public (meta tags only when viewable) | none read | T-29 | `server/gallery/src/routes.ts` |
| GET | `/game-files/:slug/.buildparty/style-frames/:file` | static | signed link or gallery viewer | none read | T-25 | `server/app/src/server.ts` |
| GET | `/games/:id/desktop/:platform` | read | the game's party or gallery rule (4 builds/min, one build at a time) | none read | T-45 | `server/app/src/desktop.ts` |
| GET | `/games/:id/export` | read | the game's party or gallery rule (6/min per party) | none read | T-28 | `server/app/src/export.ts` |
| POST | `/games/:id/remix` | write | public (party-create limit) | 64 KB | T-30 | `server/app/src/remix.ts` |
| GET | `/games/:id/remix-info` | read | public (published games) | none read | T-30 | `server/app/src/remix.ts` |
| GET | `/health` | read | public | none read | T-10 | `server/app/src/server.ts` |
| GET | `/invite/:token` | read | invite token in path | none read | T-10 | `server/app/src/server.ts` |
| GET | `/library/preview` | static | public (free CC0 and CC-BY library previews) | none read | UI-8 | `server/app/src/library.ts` |
| POST | `/matchmake/:method/:roomName` | auth | member, host or invite token (checked in onAuth) | 64 KB | T-10 | `@colyseus/core` |
| GET | `/metrics` | admin | admin account or METRICS_TOKEN | none read | T-39 | `server/obs/src/mount.ts` |
| POST | `/parties` | write | public (party-create limit: client, /48, global) | 64 KB | T-10 | `server/app/src/server.ts` |
| GET | `/parties/:id` | read | public (party id) | none read | T-10 | `server/app/src/server.ts` |
| GET | `/parties/:id/assets/uploads` | read | member or host token | none read | T-52b | `server/app/src/uploads.ts` |
| POST | `/parties/:id/assets/uploads` | upload | member or host token (1 per 5 s per member) | 21 MB | T-52b | `server/app/src/uploads.ts` |
| GET | `/parties/:id/budget` | read | host token | none read | T-32b | `server/budget/src/routes.ts` |
| POST | `/parties/:id/budget` | write | host token | 64 KB | T-32b | `server/budget/src/routes.ts` |
| POST | `/parties/:id/budget/asks/:askId` | write | host token | 64 KB | T-32b | `server/budget/src/routes.ts` |
| POST | `/parties/:id/callouts` | upload | member or host token | 1.5625 MB | T-21 | `server/app/src/callouts.ts` |
| DELETE | `/parties/:id/code` | write | host token | 64 KB | UI-2 | `server/app/src/server.ts` |
| POST | `/parties/:id/code` | write | host token makes the code, member token reads it | 64 KB | UI-2 | `server/app/src/server.ts` |
| DELETE | `/parties/:id/game` | write | host token | 64 KB | T-22 | `server/app/src/server.ts` |
| GET | `/parties/:id/game` | read | public (status only) | none read | T-22 | `server/app/src/server.ts` |
| POST | `/parties/:id/game` | write | host token | 64 KB | T-22 | `server/app/src/server.ts` |
| GET | `/parties/:id/game/logs` | read | host token | none read | T-22 | `server/app/src/server.ts` |
| POST | `/parties/:id/invites` | write | host token | 64 KB | T-10 | `server/app/src/server.ts` |
| DELETE | `/parties/:id/invites/:token` | write | host token | 64 KB | T-10 | `server/app/src/server.ts` |
| GET | `/parties/:id/library` | read | member or host token | none read | UI-8 | `server/app/src/library.ts` |
| POST | `/parties/:id/library/change` | write | member or host token (1 per s per member) | 8 KB | UI-8 | `server/app/src/library.ts` |
| GET | `/parties/:id/library/item` | read | member or host token | none read | UI-8 | `server/app/src/library.ts` |
| POST | `/parties/:id/library/pin` | write | member or host token (1 per s per member) | 8 KB | UI-8 | `server/app/src/library.ts` |
| GET | `/parties/:id/remix` | read | public (party id) | none read | T-30 | `server/app/src/remix.ts` |
| POST | `/parties/:id/ticket` | auth | member or host token | 64 KB | T-32a | `server/app/src/server.ts` |
| GET | `/parties/:id/worlds` | read | member or host token | none read | T-24 | `server/worlds/src/routes.ts` |
| POST | `/parties/:id/worlds/:worldId/continue` | write | member or host token | 64 KB | T-24 | `server/worlds/src/routes.ts` |
| POST | `/parties/:id/worlds/:worldId/restore` | write | host token | 1 KB | T-24 | `server/worlds/src/routes.ts` |
| GET | `/parties/:id/worlds/:worldId/saves` | read | member or host token | none read | T-24 | `server/worlds/src/routes.ts` |
| PUT | `/parties/:id/worlds/:worldId/thumbnail` | upload | member or host token | 512 KB | T-24 | `server/worlds/src/routes.ts` |
| GET | `/parties/:id/worlds/:worldId/thumbnail.png` | static | member or host token | none read | T-24 | `server/worlds/src/routes.ts` |
| GET | `/party-worlds/:partyId/:key/:base/:file` | static | 128-bit party web key in path | none read | T-26 | `server/app/src/live.ts` |
| GET | `/patches/:partyId/:file` | static | game token or member token | none read | T-20b | `server/app/src/live.ts` |
| GET | `/play` | static | public (redirect to /gallery) | none read | T-29 | `server/app/src/server.ts` |
| GET | `/play/*` | static | gallery view rule or play ticket (T-31b, T-32a) | none read | T-15 | `server/app/src/server.ts` |
| POST | `/safety/admin/accounts/:accountId/:action` | admin | admin account + CSRF | 16 KB | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/admin/audit` | admin | admin account | none read | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/admin/audit/verify` | admin | admin account | none read | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/admin/bans` | admin | admin account | none read | T-31 | `server/safety/src/safety.ts` |
| POST | `/safety/admin/games/:gameId/:action` | admin | admin account + CSRF | 16 KB | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/admin/queue` | admin | admin account | none read | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/levels/party/:partyId` | read | member or host token | none read | T-31 | `server/safety/src/safety.ts` |
| PUT | `/safety/levels/party/:partyId` | write | host token | 64 KB | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/me/level` | read | public (account optional) | none read | T-31 | `server/safety/src/safety.ts` |
| PUT | `/safety/me/level` | write | public (guest: this browser, same-site JSON; account: saved + CSRF) | 64 KB | T-31 | `server/safety/src/safety.ts` |
| GET | `/safety/policy` | read | public | none read | T-31 | `server/safety/src/safety.ts` |
| POST | `/safety/reports` | write | account + CSRF (own report limit) | 64 KB | T-31 | `server/safety/src/safety.ts` |
| GET | `/worlds/:slug/*` | static | public (built kits) | none read | T-22 | `server/app/src/server.ts` |

## WebSocket endpoints

| Endpoint | What | Auth | Caps | Owner |
|---|---|---|---|---|
| `WS /<processId>/<roomId>?sessionId=` | party room (Colyseus) | seat reserved by /matchmake (member, host or invite token) | upgrade: ws class; 32 KB per message; 10/s burst 20 per connection and per member; chat 0.5/s; flooding past the cap closes with 4429 | T-10 |
| `WS /play/:partyId?ticket=` | game world proxy | signed world ticket (T-32a); 10 failures/min per client; 4 connections per member | upgrade: ws class; 64 KB per client message (close 1009); 120/s burst 240 per connection (close 1008) | T-22 |

## Party room messages (client to server)

Every message counts against the room limit (per connection and per member). Extra limits:

| Message | Limit |
|---|---|
| `join` | refused after joining (joining is the seat reservation) |
| `chat-to-buddy` | plus chat limit 0.5/s burst 3 per member (model calls) |
| `vote` | room limit |
| `claim-lane` | room limit |
| `approve-plan` | room limit |
| `ready` | room limit (UI-4) |
| `lock-plan` | room limit (UI-4) |
| `set-mode` | room limit |
| `start-phase` | room limit |
| `playtest` | room limit |
| `realize-vote` | room limit |
| `reject-plan` | room limit |
| `skip-wait` | room limit |
| `join-world` | room limit |
| `playtest-start` | room limit |
| `playtest-end` | room limit |
| `rollback` | room limit |
| `conflict-pick` | room limit (T-51b) |
| `conflict-undo` | room limit (T-51b) |
| `vote-done` | room limit (UI-3) |
| `vote-reveal` | room limit; host or leader only (UI-3) |
| `publish-roblox` | room limit (T-38) |
