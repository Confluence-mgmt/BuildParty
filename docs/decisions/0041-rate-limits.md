# 0041: one limiter in front of every route (T-41)

Status: accepted (orchestrator, reversible). Task: [T-41](../tasks/T-41-rate-limits.md).

## Decision

- **One guard, before everything.** `RequestGuard` (`server/app/src/limits.ts`) wraps the HTTP server's `request` and `upgrade` events, so it runs before Express, before Colyseus's own HTTP routes (`/matchmake/...` never pass through Express) and before the `/play` proxy. Route modules keep their own specific limits (passkey ceremonies, call-outs, export, reports, failed `/play` tickets); the guard is the floor under all of them.
- **Paths are classified the way the routers read them:** case-insensitively, by every reading of the path, and the strictest class and smallest body cap win. The readings are Express's own parser (`parseurl`: the absolute form's path, backslashes turned to `/` when the URL has a `#`, dot segments kept as text), WHATWG URL (dots resolved: what Colyseus's handler sees) and the raw text before `?` (Colyseus's dispatch). Review of PR 65 found case, absolute-form, dot-segment and backslash spellings that reached a handler past its class; `tests/limits-express.test.ts` sends thousands of spellings to a real Express with every route and fails if the guard is ever looser than the route Express runs.
- **Route classes, not per-route numbers.** `auth`, `write`, `read`, `static`, `upload`, `admin`, `ws`. Each has a per-client token bucket and (except `static`) a per-account or per-member bucket. Client = the trusted-proxy address from T-27b (IPv6 per /64). Account = the signed-in account (session cookie) or the Bearer token's hash; an unchecked token only adds a bucket, the address bucket still binds. Numbers in `DEFAULT_LIMITS` are guesses sized for 2 to 6 friends behind one home address.
- **Body caps from Content-Length, 411 without it.** The guard refuses an oversize body (413) before a byte is read, using the route's cap or its class's. Chunked bodies (no length) get 411: browsers, the Colyseus SDK and Godot all send a length, and this makes one cap hold for every route, including ones whose parser has no limit (Colyseus's `/matchmake`).
- **Slow clients:** a deadline for the whole body per class (408), plus the server's `headersTimeout` (20 s), `requestTimeout` (120 s) and `keepAliveTimeout` (5 s).
- **Party creation** (`POST /parties`, remix) also counts per IPv6 /48 and for the whole server (T-32a follow-up), on top of per client.
- **WebSocket messages:** the party room keeps its per-member limit and adds one per connection; a connection that keeps sending past its own limit (40 refused messages, then 2 per second) is closed with 4429; the shared per-member limit only refuses with a notice, so one flooding tab cannot get the member's other tab closed (a member with N tabs can send N times the per-connection rate, refused by the member bucket; the ws upgrade limit bounds N) and gets no reconnection window. The transport's `maxPayload` (32 KB) is the size cap. The `/play` proxy reads WebSocket frame headers as bytes pass (payloads are skipped, never unmasked): a client message over 64 KB closes with 1009, more than 120 frames per second (burst 240) with 1008. Call-outs are HTTP only (no WebSocket).
- **Loopback is not rate-limited** (body caps and deadlines still apply): only processes on the same machine (dev, tests, e2e browsers, the image healthcheck) come from 127.0.0.1 or ::1. A reverse proxy on the same host must set `TRUSTED_PROXY=loopback` so the forwarded address counts (T-27b). `limitLoopback: true` turns it on (tests). T-24e: in production (`NODE_ENV=production`) loopback is limited like any client (decision 0024e).
- **The inventory is code.** `ROUTES` in `limits.ts` lists every route with class, auth, body cap, owner and file; `docs/ops/routes.md` is generated from it (`npm run routes` in `server/app`). `tests/routes-inventory.test.ts` scans every `server/*/src` file for route definitions and fails on a route without an entry, a stale entry, an entry shadowed by an earlier one, a stale doc, or a party room message type missing from the list.
- **Bounded maps.** Every limiter keeps at most 10,000 keys: idle (refilled) keys go first, then the oldest half (T-32a's `RateLimiter`).
- Refusals are counted in `/metrics` as `bp_http_refused_total{class,status}`.

## Why

The routes had limits in some places (passkeys, call-outs, party creation, export, reports, `/play` failures) and none in others, each written differently. One table plus one guard makes the floor visible and testable, and the inventory test keeps the next route from arriving without one.

## Later

- Per-route numbers can move into `ROUTES` when a route needs its own (the field exists for body caps).
- With several machines (Fly scale-out) the buckets are per machine; a shared store (Redis, Fly's own limits) comes with scale-out.
