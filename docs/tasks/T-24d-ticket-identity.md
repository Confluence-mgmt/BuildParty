# T-24d: game servers derive member identity from the world ticket, never from the client

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-24d. Allowed protected paths: none.
Run now, alone or alongside tasks that don't touch these files.
Dependency on T-26: T-26's end-to-end test joins worlds through these paths. If T-26 is still open, T-24d goes first and T-26 rebases onto it. If T-26 already merged, its e2e must still pass after this change; fix its test fixtures only if they relied on sending a client member id.

Files you own:

- games/_shared/net/ (join and auth)
- the 3 multiplayer kits and mp-smoke (join and save-key code only)
- the server/gamehost join path, where the world ticket is passed to the game server

Use T-32a's world ticket format and signing as is (PR 56, follow-up PR 63). Don't change server/auth/.

## Problem

T-32a ships signed member tickets and world tickets, but the Net module and the kits still trust the member id the client sends on join. This has been open since T-24b. A client can claim another player's id and take over their save slot and state.

## Do

1. Join handshake in games/_shared/net/: the client presents its world ticket only. The game server verifies the ticket's signature, expiry, party id and game id. The key comes from the env or args the gamehost passes at spawn; it must never ship in the client build. The server derives member_id from the verified ticket. Any member id the client sends is ignored, and you should remove that field from the protocol.
2. Bind peer to member: map each multiplayer peer id to its verified member_id on the server. Every kit code path that keys state by member (spawning, inventory, saves via WorldState, call-out attribution) reads it from that server-side map, never from RPC arguments.
3. One connection per member per world: a second join with the same member replaces the old peer (a reconnect). Join without a ticket, or with a bad ticket, is refused before spawning.
4. Gamehost: pass the verifying key to the game server at spawn, and keep it out of logs (redaction test). The /play proxy must already check the ticket after T-32a; the game server checks it again (defence in depth).
5. Update the 3 kits and mp-smoke to the new handshake and server-side member lookup.

## Tests (real headless Godot)

- A forged ticket, an expired ticket, and a ticket for another party are each refused before spawn.
- A valid ticket where the client also sends a different member id: the server uses the ticket's id, and the client can't read or write the other member's save.
- Same member, second connection: the old peer is dropped, and state is kept.
- In each of the 3 kits plus mp-smoke: two players with the same display name and different tickets keep separate saves.
- The verifying key never appears in client exports (grep the .pck and web build) or in logs.

## Done when

- `ci` is green with these tests on real Godot.
- PROGRESS.md closes the "kits trust client member id" item and marks T-24d done.
