# T-15i: guard main and give urgent CI runs every runner (incident, small)

- Wave: incident · Depends on: none · Milestone: M3 follow-up
- Allowed protected paths: .github/workflows/

## Goal

Main went red twice on Dec 18 and the fix PR waited about 45 minutes for
runners behind 19 other PR runs that were going to fail anyway (20-job
cap). Make GitHub Actions handle this by itself:

1. **main-guard:** on every push to `main`, run the fast checks (docs,
   lint, test shard `py`: the python suite that broke tonight, under 5
   minutes). On failure, cancel every queued or running `ci` run on open
   PRs, open or update one "main is red" issue labelled `main-red` with the
   failing job and a log excerpt. A failed full `ci` run on `main` does the
   same after one re-run of its failed jobs (flake check).
2. **Priority switch:** the PR label `priority` (or a dispatch of
   `ci-priority.yml` with the PR number) cancels every other PR's running
   `ci` run. When the priority PR merges, closes or loses the label, the
   cancelled PRs restart.
3. **Restart:** when main is green again (the next main-guard pass, or a
   green full `ci` on `main` when the full run was red), close the issue and
   start a fresh `ci` run on every cancelled PR and every PR that failed
   while main was red, tested against the fixed main, so nobody pushes to
   restart them.

Inside the free tier and the 20-job cap: main-guard is one job per push to
main.

## Files

- `.github/workflows/main-guard.yml`, `.github/workflows/ci-priority.yml`
  (new); `.github/workflows/ci.yml`: dispatch inputs `pr`, `sha`,
  `pr_branch`, `pr_title`, `pr_labels` so a restart tests the PR's fresh
  merge commit and reports `ci` on the PR head.
- `scripts/ci/ci_hold.py`, `scripts/ci/main_guard_checks.sh` (new).
- `tests/test_main_guard.py` (new).
- `docs/features/ci.md` (operator runbook), `docs/decisions/0015i-main-guard.md`,
  `docs/progress/T-15i.md`.

## Acceptance checks (each becomes a test or CI step)

1. main-guard runs on push to `main` and on completion of `ci` on `main`,
   with `actions: write` and `issues: write`, and its fast step runs
   `make docs-check`, `make lint` and `scripts/ci/test_shard.py py`.
2. A red main cancels queued and running `ci` runs of open PRs, never a
   `main` run and never a PR labelled `priority`, and opens one `main-red`
   issue (a second red updates the same issue and keeps the list).
3. A full `ci` failure on `main` re-runs its failed jobs once before it
   counts as red.
4. A green main closes the issue and dispatches `ci` for every cancelled
   PR and every PR that failed while red; it skips fork PRs, PRs with a
   conflict and PRs that already have a run going. A fast-check pass does
   not close an issue opened by a full `ci` failure, and a green commit
   that does not contain the red one closes nothing.
5. `priority` cancels the other PRs' runs; the release restarts them, or
   hands them to an open `main-red` issue so they restart on green main.
6. `ci-priority.yml` uses `pull_request_target` and never checks out PR
   code; every `ci.yml` checkout takes `inputs.sha`.
