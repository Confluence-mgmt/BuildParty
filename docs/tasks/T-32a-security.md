# T-32a: security hardening (accounts, game host, call-outs, game store)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-32a. Allowed protected paths: none.
Runs in parallel with T-32b, T-26 and T-30.

Files you own:

- server/auth/
- server/gamehost/ (proxy and spawn)
- games/_shared/net/ (bind address only)
- the server/app middleware: rate limits, ticket checks, route guards
- the call-out screenshot storage and serving code
- GameStore create (server/gamestore/)
- in app/web: only the API client (to send the signed ticket) and one new "My devices" settings page

Files to stay out of:

- server/agents/ (buddy, director, producer)
- server/budget/
- every other app/web component (T-32b owns these)
- T-30's remix code, beyond calling GameStore create

## Goal

Close every security gap the spot-checks found, so a deploy is safe to share with real friends.

## Do (each item needs a test)

Item c is already done by T-27b (PUBLIC_URL / trusted proxy). Verify its tests exist and skip it.

   a. Continuing on another device creates a new member token every time, and each member keeps at most 5 (db.ts:120). After 5 Continues, the original guest browser loses its seat. Fix: reuse or refresh one token per device (a device id cookie). Evict the least-recently-used token, never the active one. Show the member's devices so they can revoke one.
   b. Claiming a seat into an account doesn't revoke the guest token. Revoke it, or rebind it to the account session, so the old guest link can't act as that member.
   c. Without PUBLIC_URL, the origin and passkey domain come from the Host header, so behind a TLS proxy every POST returns 403 (router.ts:179). Require PUBLIC_URL in production, and fail fast at startup with a clear error. Honour X-Forwarded-Proto and X-Forwarded-Host only from a configured trusted proxy. Add the setting to deploy/fly.toml and docs/deploy.md.
   Each fix needs a test: 6 Continues keep the original seat; a revoked guest token returns 401; a proxied request with PUBLIC_URL set passes, and production without it fails at boot.
   d. The /play proxy takes a connection slot and counts a "player", which pauses the idle stop, before the game server checks the token (server/gamehost/proxy.ts:57 and :73). Anyone with a party id can reconnect-spam and lock real players out of the 16 slots. Fix: validate the party or member token in the proxy before taking a slot or counting a player, and rate-limit failed attempts per client.
      Test: 20 bad-token connects leave all slots free, and a real player still joins.
   e. Game servers bind every interface (games/.../net.gd:74, create_server(port) with no bind address). That's only safe today because Docker publishes just port 2567. Fix: bind 127.0.0.1 by default, with an explicit override for the Edgegap adapter.
      Test: the server isn't reachable on a non-loopback interface.
   f. The party-creation rate limit in server.ts treats everyone behind Fly as one client. Fix: key it per client, using the forwarded address only from TRUSTED_PROXY (T-27b).
      Test: two forwarded clients get separate limits, and a spoofed header from an untrusted source is ignored.
   g. Call-out screenshots never expire and have no per-party disk cap (about 20 MB per minute per member is possible). Fix: a per-party quota, oldest-first eviction for resolved call-outs, a TTL (e.g. 30 days after resolution), and per-member upload rate limits.
      Test: the quota is enforced, and expired files are deleted by a sweep.
   h. Screenshot links need no login, only an unguessable id. Fix: serve them only to members of that party (or through short-lived signed URLs), and keep the ids unguessable.
      Test: a non-member gets 403, and an expired signed URL fails.
   i. Signed member tickets: member ids can currently be claimed by anyone who knows them. Fix: issue a server-signed ticket (HMAC, with party id, member id and expiry) and require it on every party and game route that takes a member id.
      Test: a forged or expired ticket is rejected everywhere.
   j. Game-name race (found by T-28's reviewer, already on main): when two parties name the same game at the same moment, both end up in one game folder. Fix: allocate game ids and slugs atomically (a unique DB constraint plus retry with a suffix, or create the store repo with an exclusive create). Two parties must never share a folder, whatever their display names.
      Test: 10 concurrent creates with the same name produce 10 distinct game folders with separate histories.

## Done when

- `ci` is green, with a named test for each item a, b and d to j.
- No regressions in the M2 party test, the M3 e2e tests or the T-29 visibility matrix.
- PROGRESS.md marks T-32a done.

## Follow-up (orchestrator, after T-31b)

- k. Party guests without an account open their party's playtest links of a
  game published private or link-only: each member's session play links carry
  their own `/play` ticket (`/play/<folder>/_t/<ticket>/`).
- l. `GET /game-files/<slug>/.buildparty/style-frames/<file>` answers a signed
  Board link, or a viewer the gallery lets see the game; nobody else.
- m. (spot-check of PRs 55/56) A republish that narrows visibility or raises
  the content level issues a new build key, so old `/gallery-files/` links
  stop serving the new version.
- n. Rate limits key IPv6 clients per /64, and limiter maps stay bounded.
- o. One `/play` ticket holds at most 4 world connections (it cannot fill all 16 slots).
