# T-97: fix the root causes of flaky CI tests (M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-97.
Allowed protected paths: none.
Start: Dec 20 01:55 UTC. Runs alongside: T-96 (live party series on the CI runners).
PR title: starts with "T-97: ".

## Problem

Tests fail on busy CI runners and pass on a re-run, so a red `ci` no longer
means a real bug. Known: gamehost reconnect, worlds restart and sign-in
(identity), livereload restart ("listens, then dies"), remix-e2e publish
(60-70 s against a 60 s wait) and its phone tab step, world-e2e restart.

## Do

1. Collect every failed-then-passed `ci` run of the last two days and its
   failing step (REST API job logs).
2. Reproduce each under CPU pressure (busy loops) where possible.
3. Fix causes (real races, half-written files, waits not tied to the event,
   work that blocks the server), never with blanket retries or sleeps. Where
   a wait must grow, make it wait for the event.
4. Where a cause can't be found, make the failure say what it saw.
5. Do not dispatch harness-live, worker-eval or gates-replay. Push once per
   fix batch.

## Tests

- `server/gamestore/tests/snapshot.test.ts`: a snapshot reads the same bytes
  as `read()` for every file at a version, nothing else, and big blobs one
  by one.
- The changed suites pass under busy loops: gamehost reconnect, worlds
  identity, livereload reload, remix-e2e, world-e2e.

## Done when

- `ci` and the `docs` job are green.
- docs/features/ci.md "Flaky tests (T-97)" lists each failure, its cause and
  fix; docs/progress/T-97.md marks T-97 done.
