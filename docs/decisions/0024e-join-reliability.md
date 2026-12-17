# 0024e: joins retry on fresh two-minute tickets (T-24e)

Status: accepted (orchestrator, reversible). Task: [T-24e](../tasks/T-24e-join-reliability.md).
Evidence: the PR 65/66 spot-check (world-e2e "Cy" flake, stolen tickets, limiter gaps).

## Decision

- **Client auth window.** `Net.join` sets `multiplayer.auth_timeout` to `AUTH_TIMEOUT_S` (15 s) on the client too.
  Godot's 3 s default was still in force on the client side: a busy browser starting three wasm engines missed it.
  `--auth-timeout=S` changes it (tests only).
- **One retry, on a fresh ticket.** A join that fails before it is in (auth timeout, refused, unreachable) is
  tried once more (`JOIN_TRIES = 2`), then `connection_failed` fires and `Net.failure_text()` says it in words
  ("could not join (refused, tried twice): open the world again from the party page"). Kits show that text.
- **Fresh ticket before every try.** Net fetches a new ticket right before each join and retry and never sends the
  same one twice. Sources, in order: `Net.ticket_source` (a Callable); on the web, the party page that opened the
  game (link has `?fresh=1`): the game asks over `window.parent.postMessage` (a "Play here" frame) and
  BroadcastChannel `bp-ticket` (a game tab), and the page (`serveWorldTickets`, `app/web/party/src/lib/worldTickets.ts`)
  mints one through `POST /parties/<id>/ticket` with its own member or host token, which never goes in a URL;
  natively, `--ticket-from=<url>` with `--ticket-token=<bearer>`. Review fix: the game asks only when it joins this
  page's own party server (`ws(s)://<page host>/play/<party>`, `NetUtil.is_play_url_on`), and the page answers only a
  request that names this party and its own member, so a crafted link pointing the game at another host cannot pull a
  live ticket out of an open party tab. With no fresh ticket, the first try may use the
  link's ticket; a retry never does (it stops with "no ticket").
- **Two-minute world tickets.** `WORLD_TICKET_TTL_SECONDS = 120` for world seats from the ticket route and the
  party's `game` message (renewed once under a minute is left, so updates share one URL). A copy of a ticket
  (it sits in the page URL) is refused once expired, so it cannot take the member's seat after two minutes. Play-link
  ("build") tickets keep their 12 h life. The web shell compares world links and call-out worlds without the ticket,
  so an open "Play here" frame is not reloaded when only the ticket changed.
- **Expiry is checked at the door only.** The `/play` proxy's revoke `recheck` verifies signature, party and the
  source token but not expiry (`Tickets.verify(..., { ignoreExpiry })`), so seats already in stay; a revoked token
  still closes them.
- **Every `/play` close is logged with a reason code** (`[gamehost] /play close party=... reason="..." member=... ms=...`):
  bad ticket, too many failures, slot full, not running, world unreachable, bad request, auth timeout, refused by world,
  peer closed, world closed, too big, flood, protocol error, revoked. "Auth timeout" is a guess from the bytes: the
  connection ended at least 2.5 s after it opened while the world had sent at most 256 bytes past its handshake.
- **Limiter gaps.** Loopback is exempt only outside production (`NODE_ENV !== "production"`): party game servers run
  party-written code on the same machine. The image healthcheck (exactly `GET /health` or `/__healthcheck` from
  loopback) stays exempt, so game code cannot drain the shared loopback bucket and get the container marked unhealthy. The general guard has a per-IPv6-/48 bucket per class at 8x the per-client
  rate and burst, next to the per-client (/64) one, as party creation already had.

## Why

The spot-check traced the Cy flake to the client's 3 s auth window plus no retry, and found that a 12 h reusable ticket in
the page URL let whoever copied it take the member's seat. Short tickets plus a fresh fetch per try fix both at once: the
retry needs a fresh ticket anyway once tickets are short.

## Later

- A stolen ticket still works for up to two minutes. A one-time `jti` checked by the proxy would close that.
- Shared-address lockout: friends behind one NAT share the per-client buckets (logged in PROGRESS.md).
- When worlds move to their own origin, BroadcastChannel stops reaching the party page; the frame path
  (`postMessage` to the parent) keeps working, a game tab would need `window.opener` or a page-to-page relay.
