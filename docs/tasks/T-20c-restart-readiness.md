# T-20c: a build that starts and then crashes is never announced live

- Wave: 4l (M3 follow-up) · Depends on: T-20, T-20b, T-15d · Milestone: M3 follow-up
- Allowed protected paths: none
- Source: spot-check of PR 89 and PR 91 (Gap D, Gap E, "sends to closing peers")

## Goal

A hot-reload restart counts as ok only when the world is truly back on the
new build. Today `LiveReload.restart()` returns ok when `waitBack` timed out
but the game host merely says `running`, and it commits the new base. A build
that listens and dies a second later is committed, the merge queue settles it
`live`, and the Director announces it and offers the loser a rework, while
the world sits on a broken base.

## Do

1. **Readiness plus a settle window.** A restart is ok only when the new build
   is listening (host `running`), answers the readiness probe (its Reload
   status reports the new base, fresh, and it wrote `restored.json`), and stays
   that way for a settle window (`restartSettleMs`, default 3 s) with no exit,
   no crash restart and no stale status. Otherwise: `ok: false` with a clear
   reason, roll back to the last good base (T-20's rollback), don't commit.
   Players who don't come back in time stay "lagging" (they reconnect); they
   never roll back a healthy build.
2. **"Listens, then dies" fixture.** A fixture autoload that exits about 1 s
   after the world listens. Keep T-15d's never-listens fixture.
3. **Per-drop closing-peer limit.** Replace `closes <= 3` with a budget of N
   closing-peer lines per `Net: ... dropped` / `refused peer` event (N = 10).
   A closing-peer line with no drop event before it fails.

## Files

- `server/livereload/src/livereload.ts` (restart result and waitBack only)
- `server/livereload/tests/godot/reload.test.ts`,
  `server/livereload/tests/godot/fixtures/listens_then_dies.gd`
- `server/livereload/tests/restart.test.ts` (no Godot: mocked host, and a thin
  merge-queue integration)
- `docs/features/hot-reload.md`, `docs/decisions/0020c-restart-readiness.md`,
  `docs/progress/T-20c.md`

## Acceptance checks (each becomes a test, written first)

- Mocked host says `running` but the readiness probe never answers: `ok:
  false`, rolled back, base unchanged, the previous base started again.
- Mocked build ready, then crash-restarted inside the settle window: `ok:
  false`, rolled back.
- Mocked build ready and healthy for the window: ok, committed.
- Merge queue with LiveReload as its live target: a listens-then-dies restart
  settles `failed` with the Director, never `live`, and no rework offer.
- Real Godot: the listens-then-dies build is seen running, the restart returns
  `ok: false`, the host ends on the previous version, friends come back with
  places and coins. Client 502/503 reconnect lines are allowed only within
  that test's part of the logs.
- Real Godot: closing-peer lines stay within N per drop event.
- The new fixture passes 10 times idle and 3 times under load (results in
  `docs/progress/T-20c.md`). The existing hot-reload suite stays green.

## Out of scope

- server/mergequeue, the Director, T-26c's sandbox, net.gd (a net.gd change
  goes into progress as a note).
- A "reverted" settle that reopens a decision after a later crash (a build
  that dies after the settle window is the game host's crash-restart path).
