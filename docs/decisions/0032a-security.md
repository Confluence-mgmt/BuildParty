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
- **Signed member tickets.** `bpt1.<payload>.<mac>`, HMAC-SHA256 over
  `{party, member, expiry}`, 12 hours. Key: `TICKET_SECRET`, else 32 random
  bytes kept in the SQLite file (`server_secrets`). `Store.seatOf` is the one
  seat check for every party route that takes a member's credential (worlds,
  patches, export, call-outs, screenshots): member token, host token, or a
  ticket for this party; a forged, expired or other party's ticket is nothing.
  `POST /parties/:id/ticket` issues one for a member or host token; a ticket
  cannot mint another.
- **Where tickets ride.** Each member's `game` message carries a same-origin
  URL with their own ticket (`/play/<party>?ticket=...`). The web client
  already passes that URL to the world (`server=`), and Net keeps every query
  parameter except `token` in the handshake, so no client code changed.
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
  link (`exp`, `sig`, 24 hours) that the session message adds to each
  screenshot URL on every send.
- **Game ids.** `GameStore.create` claims `<id>.git` and the workspace with
  exclusive `mkdir`s before anything else and cleans up on failure;
  `createUnique(base)` tries `base`, `base-2`, ... The Director claims its
  folder the same way (`reserveSlug`), so two parties naming one game at once
  get two folders.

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
