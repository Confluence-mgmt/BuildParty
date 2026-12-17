# 0024d: game servers take who a player is from the world ticket

- Status: accepted
- Date: 2026-12-17
- Decided by: T-24d worker ([task](../tasks/T-24d-ticket-identity.md))

## Context

T-24b keyed kit saves by member id, but the id was the client's word
(`set_member_id`, `--member`, `?member=`): anyone in a party could load a
friend's hero, and since the reconnect takeover, take it over mid-game.
T-32a signs world tickets (`bpt1.`, HMAC-SHA256, kinds from PR 63) and the
`/play` proxy checks them, then strips them before the game server.

## Decision

| Item | Choice |
|---|---|
| Handshake | Net protocol 2. The client sends `{v: 2, ticket}` (its `/play` URL's `?ticket=`, which also stays in the URL for the proxy), or `{v: 2, token}` when it has no ticket. There is no member field. |
| Check | With a key the server verifies the T-32a ticket itself (`NetUtil.verify_ticket`): exact signature spelling, kind `world`, expiry, `--party`, a member id of letters, digits and `_ - . :`. Any other field is ignored. Refused before `complete_auth`, so nothing spawns. |
| Identity | `Net.member_of(peer_id)`: the ticket's member; `peer-<id>` on a keyless local server; `local` offline. The kits set `member_id` in their spawn setup from it; the `set_member_id` RPC is gone. mp-smoke saves each member's place the same way. |
| One seat per member | A second join with the same member drops the older peer first (a reconnect). The kits' `~N` path stays as a fallback for the frame where the old node is not freed yet. |
| Key delivery | `LocalGameHost` (`setTicketKey`, called by `createPartyServer` with `ticketKey(store.sqlite)`) puts the key in the child's env `BP_TICKET_KEY` (base64url) and adds `--party=<id>`. Never an argument (`/proc/<pid>/cmdline` is world-readable, the args are logged). Net reads it once and unsets it. The parent's `TICKET_SECRET` is not passed on. Every log line from a world has the key (base64url, base64, hex, raw text) replaced by `[redacted]`. |
| Not in builds | The key only exists at run time on the server; the test builds the Web export with the key in the environment and greps every file (`.pck`, `.wasm`, `.js`, `.html`). |

## Not done, and why

- **Game id.** The ticket has no game id (format fixed by T-32a, `server/auth`
  unchanged). One world runs per party, and the key plus `--party` bind a
  ticket to it; a per-game claim would need a new ticket field.
- **Edgegap.** The adapter gets no key (it is off until `EDGEGAP_TOKEN`).
  Shipping the party server's master key to a third-party machine is a bigger
  exposure than a local child process; Edgegap worlds keep T-22's token check
  and would need a per-world key or a ticket kind signed with a derived key.
- **The key and game code.** The world process runs agent-written game code
  and holds the key (Net drops it from the env, but it is in memory). The
  local world shares the app's user and could read the database anyway, so
  this adds no new exposure today; isolating worlds (own user, no app env) is
  a follow-up. The app's other secrets still reach worlds through the
  inherited environment (pre-existing, T-22).
- **Ticket lifetime.** Checked on join only (12 h tickets); a revoked token's
  live world connection is closed by the proxy's `recheck` (T-32a), not by
  the world.

## Tests

- `server/worlds/tests/godot/identity.test.ts` (real Godot, `make worlds-test`):
  forged, expired, other-party, play-link and token-only joins refused before
  spawn; two "Sam"s with different tickets each claiming the other keep
  separate saves in the 3 kits and mp-smoke; a returning Sam claiming the other
  id gets their own save and leaves the other untouched; same member twice:
  old peer dropped, state carried (platformer, mp-smoke).
- `server/gamehost/tests/godot/tickets.test.ts`: a world started by the local
  host with the key refuses token-only, forged and other-party joins itself
  (proxy without `authorize`); the key is in no Web export file.
- `server/gamehost/tests/local.test.ts`: key in env with `--party`, never on
  the command line, redacted from logs, `TICKET_SECRET` not inherited.
- GUT `games/mp-smoke/tests/test_tickets.gd`: the ticket check against
  fixtures signed like `server/auth/src/ticket.ts`.
- `deploy/worlds-check.sh`: in the image, party A's ticket sent straight to
  B's world (past the proxy) is refused with `wrong-party`.

## Update (T-26b)

The game host no longer passes the ticket key: worlds get their party's world
key in `BP_WORLD_KEY` (decision 0026b), and world tickets are signed with it.
