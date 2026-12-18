# T-20d: players auto-reconnect after a rollback or world crash

- Wave: 4m (M3 follow-up) · Depends on: T-20c (PR 103), T-24d, T-24e · Milestone: M3 follow-up
- Allowed protected paths: none
- Source: the open item in docs/progress/T-20c.md (clients that followed a
  dying build are stranded) and the T-32b gap "no auto-reconnect after a world crash"

## Problem

When a hot-reload build starts and then dies, T-20c rolls the world back to
the last good version. Players whose game client already followed the dying
build stay on a dead connection until they leave and rejoin from the party
page. The same happens after any world crash and restart. For friends, the
world just freezes.

## Files owned

- the Net autoload's client reconnect logic (`games/_shared/net/`, synced to
  every game and kit with `scripts/game/sync_net.py --all`);
- the web glue that asks the party page for a fresh world ticket (T-24e's
  broker, `app/web/party/src/lib/worldTickets.ts`) and its "world back" hint;
- the few lines of `games/_shared/reload/reload.gd` that hand a lost world to
  Net instead of giving up (no change to T-20c's restart or rollback logic);
- tests, `docs/features/hot-reload.md` (reconnect section), `docs/progress/T-20d.md`,
  a decision doc.

Stay off: T-20c's restart and rollback logic, the merge queue, T-26c's
sandbox, T-47's wiring, the UI components (only the existing in-game
overlay and Net's own small banner).

## Do

1. **Detect a lost world.** On the client, a closed connection or 5 missed
   server heartbeats means "world lost". A deliberate `Net.leave()` or a kick
   (the server says goodbye first) is not lost.
2. **Reconnect with backoff.** Exponential backoff with jitter: 0.5 s, 1, 2,
   4, then 8 s at most, for up to 60 s. A fresh world ticket before every try
   (T-24e's sources). Reconnect to whatever version runs now.
3. **Server hint.** When the party page sees the world back (the party's
   `game` message goes to running, or its version or restart count changes),
   it tells its game to reconnect now, which skips the wait. A restart the
   world announced (Reload's `_restarting`) retries at the first step.
4. **State on return.** Same member (the ticket's member id); the kit's
   persistence restores the hero. "Reconnecting…", then "Back in the world".
5. **Give up cleanly.** After the limit: "The world is down. Rejoin from the
   party" with a button, and no more tries.
6. **Clean up the old peer** before the new one connects (closing-peer budget
   of T-20c holds).

## Acceptance checks (tests)

- 2 clients in a world when T-20c's "listens, then dies" reload happens: both
  are back on the restored version within 15 s, same member ids, no manual
  rejoin (`server/livereload/tests/godot/reload.test.ts`).
- A world crash and restart (the game server is killed): clients reconnect
  when it is back (`server/gamehost/tests/godot/reconnect.test.ts`).
- An expired ticket during the retry leads to a fresh ticket and a successful
  reconnect (same suite).
- A world that stays down: retries stop at the limit and the rejoin message
  shows (same suite).
- A deliberate leave and a kick do not reconnect (same suite).
- Unit: the backoff schedule (GUT, `test_net_util.gd`) and the party page's
  world-back hint (`app/web/tests/unit/worldTickets.test.tsx`).

## Out of scope

- Native desktop clients get no "reconnect now" hint (they have no party page);
  they rely on the backoff (8 s at most between tries).
- Close codes from the /play proxy: Godot's WebSocket multiplayer peer does
  not expose the close code once the server is gone; the server's goodbye
  message is what tells a kick apart.
