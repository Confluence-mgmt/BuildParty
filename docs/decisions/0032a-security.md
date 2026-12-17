# 0032a: security hardening for accounts, worlds, call-outs and game ids

Status: accepted (T-32a, orchestrator call, reversible). Revisit before a
public launch.

## What we chose

- **One member token per device.** Continue (`/auth/me/games/:id/continue`)
  and claim give the browser a `bp_device` cookie (httpOnly, 400 days) and
  bind the member token to it. Continuing again on the same device replaces
  that device's token instead of adding one. Past 5 tokens per member the
  least recently used goes, never one a live connection holds (rooms mark
  their connections' tokens active). `member_tokens` gained `device_id`,
  `label` and `last_used_at` (migrated in place).
- **My devices.** `GET /auth/me/devices` lists every device signed in to the
  account's seats; `DELETE /auth/me/devices/:id` revokes its tokens and drops
  its live connections (close code 4401). Page: `/account/devices`.
- **Claim retires the guest token.** Claiming a member seat revokes that
  member's guest tokens (from an invite join, no device) and the proof token,
  and returns `tokens` with a new device token for the claiming browser; the
  web client stores it in the seat. Device tokens from Continue stay. The host
  token is the party's own and stays (host routes need it).
- **Signed /play tickets.** `bpt1.<payload>.<mac>`, HMAC-SHA256 over
  `{party, member, expiry, source}`, 12 hours. Key: `TICKET_SECRET`, else 32
  random bytes kept in the SQLite file (`server_secrets`). `source` is the
  start of the SHA-256 hash of the token the ticket was made from (a member
  token or the host token); `Store.playTicket` accepts a ticket only while
  that token is still live, so signing a device out, an LRU eviction or a
  claim voids its tickets at once.
- **Tickets open /play only.** They travel in URLs (logs, Referer, history),
  so `Store.seatOf`, the one seat check for party routes (worlds, patches,
  export, call-outs, screenshots), takes a member or host token as Bearer and
  refuses every ticket. `POST /parties/:id/ticket` issues one for a member or
  host token; a ticket cannot mint another.
- **Where tickets ride.** Each member's `game` message carries a same-origin
  URL with their own ticket (`/play/<party>?ticket=...`). The room issues it
  from the connection's token and reuses it until under an hour is left, so
  status and player-count updates keep the same URL and the world frame does
  not reload. The web client already passes that URL to the world
  (`server=`), and Net keeps every query parameter except `token` in the
  handshake, so no client code changed.
- **Claim drops the guest's connections.** The guest tokens a claim revokes
  fire the same revoke event as My devices: every connection holding one is
  closed with 4401 (a leaked guest link stops working at once). The claiming
  browser reloads with its new device token. A revoked session gets no
  Colyseus reconnection window (a dropped tab waiting for one loses it, and
  `onReconnect` checks the token again), and the `/play` proxy closes the
  world connections whose ticket no longer passes (`recheck`).
- **/play checks before it counts.** The proxy calls `authorize` before it
  takes one of the 16 slots or counts a player. Failures are limited per
  client (10, then one a minute; the client is the trusted-proxy address,
  T-27b). The ticket is stripped before the game server sees the request. A
  client that half-closes now frees its slot at once (it used to hold it).
- **Worlds bind loopback.** `Net.start_server` listens on `--bind=`, default
  `127.0.0.1`. The Edgegap image passes `--bind=0.0.0.0`.
- **Per-client party limit.** `POST /parties` is keyed by `clientAddress`
  (forwarded address only from `TRUSTED_PROXY`).
- **Screenshots.** `ShotKeeper` (`server/app/src/shots.ts`): 50 MB per party,
  oldest resolved call-outs evicted first (nothing is evicted when that would
  not make room), deleted 30 days after resolution by an hourly sweep (and
  unreferenced files 30 days old), 5 MB burst and 10 MB an hour per member.
  `/callout-shots/` answers members only: a member credential, or a signed
  link (`exp`, `sig`) that the session message adds to each screenshot URL.
  The expiry is rounded up to a 12-hour boundary (24 to 36 hours left), so the
  link stays the same for hours and browsers keep their cached copy. Only
  `fixed` and `dropped` call-outs count as resolved (a `failed` one can be
  retried). When `callouts.json` cannot be read, that party is skipped: no
  eviction and no sweep.
- **Game ids.** `GameStore.create` claims `<id>.git` and the workspace with
  exclusive `mkdir`s before anything else and cleans up on failure;
  `createUnique(base)` tries `base`, `base-2`, ... The Director claims its
  folder the same way (`reserveSlug`), so two parties naming one game at once
  get two folders; a brief that fails gives its folder back. The
  `server/agents/director` and `server/remix` touches are outside the brief's
  file list (the orchestrator was told).

- **Play links for guests (follow-up k).** Builds of a private or link-only
  game are the party's. A guest has no account, and builds run sandboxed (an
  opaque origin), so their own `.wasm`/`.pck` fetches carry no cookie. The
  ticket therefore rides in the path: the room rewrites every `playUrl` in a
  member's session to `/play/<folder>/_t/<ticket>/` (their own ticket, the
  same one as the world link), relative URLs keep it, and the gallery's
  `/play` handler strips it and treats a live ticket of a party that made the
  game as a maker (`Store.ticketParty`). Responses carry `Referrer-Policy:
  no-referrer`. Revoking the token ends the link. Buddy chat lines keep the
  plain link.
- **Style frames (follow-up l).** Board image cards get a signed link that
  does not expire (`Tickets.signForever`, the Board keeps the URL); without
  it, only a viewer the gallery lets see the game gets the file.

- **Two kinds of ticket.** A ticket says what it opens (`u`): `world` (the
  world's WebSocket seat, in the `game` message) or `build` (play links,
  which people copy and share). The proxy takes only `world`, the gallery's
  `/play` only `build`. `POST /parties/:id/ticket?use=build` makes a play-link one.
- **Republish narrows, keys rotate (m).** `GalleryStore.publish` issues a new
  build key when visibility narrows or the content level rises, like
  `setVisibility`; before, the old key survived and `/gallery-files/` (which
  checks only the key) kept serving the new version on old public links.
- **Limits (n, o).** `addressKey` counts IPv6 per /64 (IPv4 per address) for
  party creation and failed `/play` attempts; `RateLimiter` drops refilled
  buckets past 10,000 keys, then the oldest half. One member holds at most 4
  world connections, whichever of their tickets they use (`Store.worldSeat`
  tells the proxy the member). Signatures must be spelt exactly (base64url
  decoding forgives extra characters), and a ticket without `u` is refused.

## Why

These are the gaps the M3 and M4 spot-checks found. Each fix is the smallest
that closes the gap without new services or new client flows.

## Left open

- Kits still take the member id a client sends (`set_member_id`): a member
  could load another member's hero save inside the same party. The proxy
  knows the ticket's member; passing it to Net (for example an injected
  `bp_member` query the server reads from the peer's handshake) is a kit and
  Net task.
- A ticket is checked when the world connection opens. A world that runs
  more than 12 hours without a `game` update keeps ticket links that expire;
  reconnects after that need a page reload.
- The host token is not device-bound and cannot be revoked from My devices.
- Play-link tickets reach a member only in session messages; a tab with no
  session change for 11 hours or more keeps a link that soon expires (reload).
  Buddy chat lines keep the plain link (404 for guests on private games).
- Party creation is limited per IPv6 /64; a home with a /56 or /48 has many.
  A looser per-/48 or global limit is a follow-up.
- Board image cards made before follow-up l have unsigned style-frame URLs:
  they now 404 for the party's private and unpublished games.
- `recheck` uses the full ticket check, so a revoke in a party also closes
  that party's world connections opened from tickets that have since
  expired (worlds open over 24 hours). The client reconnects with a fresh
  ticket after a page reload.
