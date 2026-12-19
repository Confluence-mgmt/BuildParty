# 0015i: Red main holds PR CI; priority PRs get every runner

- Status: accepted (T-15i)
- Depends on: 0015e (CI speed: groups, change filter, shards)

## Context

The repo runs up to 19 PRs at once on a 20-job runner cap. On Dec 18 main
went red twice; each time every open PR's `ci` run was doomed, yet kept its
runners, and the fix PR queued about 45 minutes behind them. Merge queues
would stop this, but the repo is user-owned and GitHub offers merge queues
to organisation repos only.

## Decision

1. **main-guard** (`.github/workflows/main-guard.yml`): fast checks on
   every push to main; a failure, or a full `ci` failure on main that fails
   again after one re-run of its failed jobs, cancels every open PR's `ci`
   run and opens one `main-red` issue. The issue holds the state (hidden
   JSON comment: red commit, since when, held PRs), so no store is needed.
2. **Release:** a green check on a commit containing the red one closes the
   issue and dispatches a fresh `ci` on each held PR and each PR that failed
   while red. A fast pass never closes a hold opened by the full `ci`.
3. **Restart by dispatch, not re-run:** a re-run reuses the old merge commit
   (with the red main in it). `ci.yml` takes dispatch inputs `pr` and `sha`
   (the PR's merge commit, recomputed on the current main); every checkout
   uses `inputs.sha`. The run reports `ci` on the PR head. Only same-repo PRs
   restart this way: a dispatch run has the repo's secrets, so fork code
   never runs in it.
4. **Priority:** label `priority` (or a `ci-priority.yml` dispatch)
   cancels every other PR's run; release restarts them, or hands them to an
   open `main-red` hold.

## Consequences

- One extra job per push to main (free on a public repo).
- The `ci-done` job may hold one runner up to 45 minutes while a failed
  main run re-runs; that happens only when main's full `ci` fails.
- A cancelled run's `ci` check shows red until the restart's green one,
  newer, replaces it.
