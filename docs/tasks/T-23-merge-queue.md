# T-23: live merge queue for many lanes at once

- Wave: M3 wave 4 (alone: touches the harness and reload paths) · Depends on: T-20, T-21 · Milestone: M3
- Allowed protected paths: none

## Goal

Four friends direct four lanes at the same time without breaking each other's
work or the live world.

## Files

- `server/mergequeue/` (new): queue, rebase, gate cache, stacked batches,
  conflicts through the Director, Board view, tests, README
- Hooks: `server/harness` (`HarnessOptions.submit`: hand a gated change to
  the queue instead of merging it; `treeHash`), `server/livereload` (the
  queue's live step calls `LiveReload.apply`), `server/gates` (optional
  per-gate progress callback for the Board)
- `Makefile` target `mergequeue-test` (in `make test`)
- `docs/decisions/0023-merge-queue.md`

## Do

1. Merge queue: an ordered queue per game. Each finished worker change is
   rebased on the current live version, re-gated (build, then playtest, then
   reviewer, using cached results when nothing they depend on changed),
   merged, and then live-patched (T-20). One merge at a time per game; gates
   for queued items may run in parallel.
2. Conflicts: use path claims from the Board. Two lanes touching the same
   file go to the Director, who asks both owners (through their buddies) which
   version wins, or merges them when compatible. A queued item whose base
   moved and no longer applies is sent back to its worker with the new base.
3. Batching: when several small patch-safe changes are queued, they may be
   merged as one live patch if each passed its gates on top of the others (a
   stacked check).
4. Fairness and priority: call-out fixes (T-21) jump ahead of new features.
   No lane waits more than N items.
5. Visibility: queue state on the Board (position, ETA, gate in progress) for
   each task.
6. Tests: simulate 4 lanes producing 12 changes, with 2 conflicting and 1
   breaking. Assert the final live world includes every non-conflicting
   change, the conflict was resolved through the Director, the broken one was
   rejected, and clients converged after every merge.

## Acceptance checks

- `ci` green with the 4-lane simulation.
- `docs/PROGRESS.md` updated with throughput numbers (changes per hour in
  CI); T-23 done.

## Out of scope

Cross-game merges.
