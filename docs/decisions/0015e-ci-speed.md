# 0015e: CI speed (superseded runs, fail-fast order, change filter, shards)

- Status: accepted (T-15e)
- Depends on: 0002 (Godot CI layout), T-15c (apt wrapper), T-49b (docs job)

## Context

On Dec 17 the repo opened 88 PRs and ran `ci` 391 times. A full run was 33
jobs, a median 20.6 minutes of wall time and 48.6 runner-minutes, and the
slowest job (`make test`, 16 minutes, one job) waited behind a 20-job
concurrency limit, so the median run queued about 10 minutes for a runner.
The old group `ci-${{ github.ref }}` already cancelled superseded PR runs,
but it also cancelled main pushes: 12 of the last 23 main runs were cancelled
by the next merge, so main was often never checked at a given commit.

## Decision

1. **Concurrency.** PR runs: group `ci-pr-<number>`, `cancel-in-progress`
   only for `pull_request`. Every other run (push, dispatch) is grouped by its
   own `run_id`, so GitHub neither cancels it nor replaces it while pending
   (a shared group with `cancel-in-progress: false` would still drop a
   pending older main run). `harness-live` uses one group, never cancelled,
   so a paid run never stops mid-way and two never overlap. GitHub keeps one
   pending run per group, so a third dispatch replaces a waiting second one
   before it starts; accepted (nothing spent, and the newest ask wins).
2. **Fail fast.** `docs`, `lint` and `games` (which now also holds the change
   filter) need nothing and take about a minute. Every Godot, compose and
   `make test` job needs all three. The job ids feeding `ci` are unchanged,
   so the branch ruleset (required check `ci`) is unchanged.
3. **Change filter.** `scripts/ci/changes.py` reads `git diff --name-only
   --no-renames HEAD^1 HEAD` on the PR's merge commit (a move lists both
   paths). Docs-only is an allowlist of prose no suite reads
   (`docs/tasks/`, `docs/progress/`, `docs/decisions/`, `docs/features/`, the
   docs index, PROGRESS, launch and spend-log pages, top-level `*.md`); code
   reads `docs/ops/`, `docs/policy/`, `docs/legal/`, `docs/debug-log.md` and
   `docs/protocol.md`, so those run everything, and a test fails if code
   starts reading an allowlisted path. Docs-only: skip the per-game matrix, image and the three
   e2e suites; `test` runs shard `py` (packages build plus the python tests,
   which read the docs). Only server, web, test, tool or `.claude/` files:
   skip the per-game Godot matrix (those jobs read only `games/`,
   `scripts/ci/` and the workflow), run everything else. Anything else, an
   empty diff, or any non-PR event: run everything.
4. **Gate.** `scripts/ci/gate.py` reads `toJSON(needs)`: every job must
   succeed, except a job listed as skippable whose filter flag is `false`
   (and only if the `games` job itself succeeded).
5. **Shards.** `make test` runs as 3 matrix shards of the same `test` job
   (`scripts/ci/test_shard.py`): shard 1 is every non-Godot target read from
   the Makefile plus the python suite, shards 2 and 3 split the real-Godot
   suites. Shards 1+2+3 equal `make test` (test enforced).
6. **Caches.** Godot editor and web templates (already keyed on
   `godot-version` + checksums), Docker layers (`type=gha`, already), apt
   `.deb`s (T-15c, already). New: `~/.npm` (keyed on every lockfile) and
   Playwright browsers (keyed on the two lockfiles that pin Playwright).

## Why not

- **dorny/paths-filter:** a third-party action with write-free but broad
  inputs; a 60-line script is testable offline and has no new dependency.
  Same method (glob rules over the PR's changed files).
- **Folding the 5 per-game jobs into one:** cuts 20 jobs per run, but
  existing tests pin the job names (`test_godot_ci.py`); a later task can
  propose it.
- **Skipping e2e suites on web-only PRs** (the brief's example): the three
  e2e suites drive the web app, so a web change must run them.
- **pip cache:** `lint` installs one package in seconds; nothing to win.
- **Merge queue:** not enabled on this repo; `merge_group` runs would run
  everything (non-PR event), so turning it on later needs no change here.

## Mechanisms without a cited source

- Grouping non-PR runs by `run_id`: GitHub keeps at most one pending run per
  group, so any shared group can drop a pending main run; a unique group is
  the only way to never drop one.
- Shard 1 computed as "the Makefile's test targets minus shards 2 and 3": a
  new target can never be silently left out of CI.
