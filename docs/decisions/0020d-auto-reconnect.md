# 0020d: Game clients reconnect a lost world on their own

Status: accepted (T-20d). Builds on 0018 (Net), 0020c (restart readiness),
0024d (member id from the ticket) and 0024e (fresh tickets).

## Context

After T-20c a build that listens and then dies is rolled back, but players
whose game had followed it stayed on a dead connection, and after any world
crash and restart the game did not reconnect by itself (T-32b gap). Reload
had a fixed 0.5 s retry loop that re-instanced the main scene, ran only in
games with Reload, reused the link's ticket, and gave up silently.

## Decision

- **Net owns reconnecting**, for every game (with or without Reload). A
  connection that closes with no goodbye, or 5 missed heartbeats (2 s each),
  is a lost world. Reconnecting is on by default (`Net.auto_reconnect`).
- **Backoff:** equal jitter (half the step fixed, half random), steps 0.5,
  1, 2, 4, 8 s (cap), limit 60 s; after an announced restart, 8 tries on
  the first step, then the usual doubling (fewer than 30 ticket fetches a
  minute, the auth limiter's per-account rate). A loss just past the limit
  still gets one try. Cited: AWS "Exponential Backoff and Jitter"; Socket.IO's
  reconnection delay, max and randomization factor.
- **Episode:** the backoff and the limit start over only after 10 s
  connected (`STABLE_S`). Justification (no direct source): a build that
  comes up and dies again (T-20c's case) must not reset the clock on every
  short-lived connection, or the client would loop forever.
- **Fresh ticket before every try** (T-24e's sources). A source that gives
  nothing skips the try, as 0024e requires. Exception to 0024e: a client
  with no ticket source at all (native, link only) reuses the ticket of the
  last connection that got in, to the same world URL; it is the only
  ticket it has, and T-24e's "never reuse" was about join retries that have a
  source. Cited for reconnecting the same member: Colyseus `reconnect()`.
- **Heartbeat misses are unanswered pings**, not wall time, and a client
  whose frames stopped for over 2 s counts afresh. Cited: Discord's gateway
  (a heartbeat with no ACK since the last one means a zombied connection).
- **Goodbye before an intended close:** `_bye(reason)` RPC, then close 0.3 s
  later. A client that got a goodbye never reconnects. Cited: Socket.IO
  (`io server disconnect` is not retried). The 0.3 s delay is ours: Godot's
  client drops packets read in the same poll as the close (seen in the kick
  test: the goodbye was lost and the two windows kicked each other).
- **Hint:** the party page posts `bp-world-back` when its `game` message
  shows the world running again (or a new version or restart count); Net
  tries at once. Cited: Discord gateway op 7 Reconnect. No new server
  message: `game` already goes out on every change.
- **Clean slate:** free the nodes the old world spawned on this client and
  drop the old peer before dialing. Justification: the new world spawns
  heroes under new peer ids, and leftovers would be ghosts; dropping the
  peer first keeps T-20c's closing-peer budget.
- **Reload hands over:** its own lost-server loop no longer runs for a lost
  world (Net's does), only when Net's is off or a first join fails; a client
  without the new base's build keeps reconnecting (`Net.reconnect`), and one
  that moved to it joins in keep-trying mode (`--reconnect`, or the page's
  `bp-reconnect` sessionStorage flag). No change to T-20c's restart or
  rollback.

## Consequences

- Friends are back in about half a second after a rollback (local runs),
  and within the backoff after a crash restart.
- Desktop clients have no hint: up to 8 s extra between tries.
- New public Net API: `status()`, `is_reconnecting()`, `kick()`,
  `expect_restart()`, `reconnect()`, `rejoin()`, signals `reconnecting` and
  `reconnected`. `disconnected` now means "gone for good".
