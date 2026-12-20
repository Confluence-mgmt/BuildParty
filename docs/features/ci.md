# CI

## What it does

`ci.yml` runs on every pull request, every push to `main` and every studio
dispatch. Its `ci` job is the one required check of the branch ruleset. Since
T-15e ([decision 0015e](../decisions/0015e-ci-speed.md)):

- A new push to a PR cancels that PR's older run within seconds. Pushes to
  `main` and dispatches are never cancelled or replaced.
- `docs`, `lint` and `find games` (which also runs the change filter) start
  first. Every expensive job waits for them, so a broken docs link or lint
  error fails the run in about 2 minutes without starting Godot.
- A PR runs only the suites its files can affect (table below). A push to
  `main` always runs every suite.
- `make test` runs as 3 parallel shards instead of one 16-minute job.

| PR changes only | Skipped | Still runs |
|---|---|---|
| `docs/tasks/`, `docs/progress/`, `docs/decisions/`, `docs/features/`, `docs/README.md`, `docs/PROGRESS.md`, `docs/launch.md`, top-level `*.md` | per-game Godot jobs, image, party/world/remix e2e, `make test` shards 1-3 | docs, lint, test shard `py` (packages build + python tests) |
| `app/`, `server/`, `packages/`, `tests/`, `tools/`, `deploy/`, `.claude/`, Docker and root npm files, any other `docs/` file (code reads `docs/ops/`, `docs/policy/`, `docs/legal/`, `docs/debug-log.md`, `docs/protocol.md`) | per-game Godot jobs | everything else |
| anything else (`games/`, `scripts/`, `vendor/`, `Makefile`, `.github/`, ...) | nothing | everything |

## How it works

- **Concurrency:** group `ci-pr-<n>` with `cancel-in-progress` for
  `pull_request`; any other event is its own group (`run_id`).
  `harness-live.yml` has one group, `cancel-in-progress: false`: a running
  paid run is never cancelled and a second dispatch waits; a third replaces
  the waiting second one before it spends anything (GitHub keeps one
  pending run per group).
- **Change filter:** the `games` job checks out the PR's merge commit with
  `fetch-depth: 2` and pipes `git diff --name-only --no-renames HEAD^1 HEAD`
  (a move lists both paths) into
  `scripts/ci/changes.py --event <event>`, which prints `godot`, `heavy`
  and `shards` outputs. An empty diff or a failed diff runs everything.
- **roblox** (T-35) needs `docs`, `lint` and `games` like every expensive job and always runs (not skippable).
- **worker-eval** (T-54, wired by T-15g) is the same: it needs `docs`, `lint` and `games` and always runs. It reads `docs/spend-log.md`, so that file is not docs-only: a PR changing it runs every suite.
- **Skips:** per-game jobs have `if: needs.games.outputs.godot == 'true'`;
  image and the e2e suites `if: needs.games.outputs.heavy == 'true'`.
- **Gate:** `ci` (`if: always()`, same `needs` as before) runs
  `scripts/ci/gate.py` on `toJSON(needs)`. A job passes if it succeeded, or
  if it was skipped and it is in `SKIPPABLE` with its flag `false`. A
  failure, a cancel, or a skip of `docs`, `lint`, `test` or `games` fails.
- **Shards:** `scripts/ci/test_shard.py <1|2|3|py>`. Shard 2: mp, worlds,
  gamehost, livereload, app. Shard 3: callout, mergequeue, live-world,
  engines, gates. Shard 1: every other `make test` suite, read from
  `make test-suites`, then the python suite. Shards 1-3 first install the
  Web export templates and run `make app-test-deps`: in one serial
  `make test` earlier targets had done both, and live-world's secrets test
  and gamehost's typecheck rely on it (found on the first sharded run).
  Shard 1 joined in T-15h, when suites started running in Makefile order;
  `make test` itself now lists `app-test-deps` first.
- **Caches:** Godot editor and web export templates (keyed on
  `scripts/ci/godot-version` + `checksums.sha256`), Docker layers
  (buildx `type=gha`, `mode=min`), apt `.deb`s (T-15c), `~/.npm` (keyed on
  every `package-lock.json`), Playwright browsers (`~/.cache/ms-playwright`,
  keyed on the `app/web` and `tests/mp` lockfiles).

## Main guard and priority (T-15i)

When `main` is red, every open PR's `ci` run fails too, and those doomed
runs hold the 20 runners the fix PR needs. On Dec 18 the fix waited about
45 minutes behind 19 such runs. Now GitHub Actions handles it by itself
([decision 0015i](../decisions/0015i-main-guard.md)):

- **`main-guard.yml`, on every push to `main`:** runs the fast checks
  (`scripts/ci/main_guard_checks.sh`: `make docs-check`, `make lint`,
  `scripts/ci/test_shard.py py`; about 2-4 minutes, the checks that broke
  main both times tonight). On failure it cancels every queued or running
  `ci` run of an open PR (never a `main` run, never a PR labelled
  `priority`) and opens one issue, "main is red: CI on open PRs is held",
  labelled `main-red`, with the failing check and a log excerpt. A second
  red push updates the same issue.
- **The full `ci` on `main`:** when it fails, main-guard re-runs its failed
  jobs once and waits for them (up to 45 minutes), so a real-Godot flake
  never cancels 19 PR runs. A second failure holds the same way, with the
  failed job names and the end of their logs in the issue.
- **Green again:** the next main-guard pass (or, if the hold came from the
  full `ci`, the next green `ci` on `main`) on a commit that contains the
  red one closes the issue and starts a fresh `ci` run on every held PR and
  every PR whose run failed while main was red.
- **Restart = fresh merge commit.** A plain "re-run" tests the PR's old
  merge commit, the one with the red main in it, and fails again. So
  `scripts/ci/ci_hold.py` waits until GitHub has recomputed the PR's merge
  commit on top of the current `main`, then dispatches `ci.yml` on the PR's
  branch with inputs `pr`, `sha` (that merge commit), `pr_branch`,
  `pr_title`, `pr_labels`. Every checkout in `ci.yml` takes `inputs.sha`,
  the change filter and the docs PR check treat the run as a PR run, and
  the `ci` check lands on the PR head, where auto-merge sees it. Fork PRs,
  PRs with a conflict and PRs that already have a run going are skipped
  and listed in the closing comment.
- **Priority switch (`ci-priority.yml`):** label a PR `priority` and every
  other PR's running `ci` run is cancelled (issue "CI held for priority PR
  #n", label `ci-priority`). When that PR merges, closes or loses the
  label, the held PRs restart; if main is red at that moment they join the
  `main-red` issue instead and restart when main is green. It runs on
  `pull_request_target` from `main`'s copy and never checks out PR code.
- **Workers:** an open issue labelled `main-red` means main is red
  (`gh api 'repos/Confluence-mgmt/BuildParty/issues?labels=main-red&state=open'`).
  Do not push to restart a held PR; it restarts by itself.

### Runbook: main is red

1. Nothing to do to stop the others: main-guard already cancelled their
   runs (check the `main-red` issue).
2. Open the fix PR and label it `priority` (or, from anywhere with gh:
   `gh api -X POST repos/Confluence-mgmt/BuildParty/actions/workflows/ci-priority.yml/dispatches -f ref=main -f 'inputs[pr]=N' -f 'inputs[action]=priority'`).
   It now has every runner.
3. The fix merges (auto-merge). main-guard runs on that push, passes,
   closes the issue and restarts every held PR. Nobody pushes.
4. If a PR is listed as not restarted (conflict, fork, merge commit not
   ready), merge main into it or run
   `python3 scripts/ci/ci_hold.py restart --pr N` (needs a token with
   `actions: write`, from `GITHUB_TOKEN`, `GH_TOKEN` or `gh auth token`).
5. A red full `ci` on `main` that main-guard missed (the fast checks
   passed): the issue opens after the failed jobs fail twice; the same
   steps apply, and only a green full `ci` closes it.

## Rules for every PR (T-15h)

Green PRs were going stale from merge conflicts, not from main moving:
main does not require branches to be up to date, and merge queues need an
organization-owned repo (this one is a personal account's). PR 76 lost 4 of
its 7 green runs to conflicts on two Makefile lines that every PR adding a
suite edited.

- **Adding a test suite:** put these lines in your suite's own block, with
  its comment above them, and touch no other line of the Makefile:

  ```make
  TEST_SUITES += foo-test
  .PHONY: foo-test
  foo-test:
      cd server/foo && npm ci && npm test   # recipe lines start with a tab
  ```

  Any other target gets only its `.PHONY: <target>` line. There is no shared
  `.PHONY:` list and the `test:` rule names no suite
  (`test: app-test-deps $$(TEST_SUITES)`, with `.SECONDEXPANSION:` so it sees
  suites defined below it). The ci shards read `make test-suites`; a suite
  not in a fixed shard runs in shard 1. `tests/test_makefile_layout.py`
  enforces the layout.
- **Merging main:** merge main into your PR only when GitHub reports the PR
  as conflicting (`mergeable_state` is `dirty`), or when CI needs a fix that
  landed on main. Never merge main just because it moved: every push
  restarts CI and throws away a green run. Check with
  `gh api repos/Confluence-mgmt/BuildParty/pulls/<n> --jq .mergeable_state`.

## Flaky tests (T-97)

A red `ci` should mean a real bug. On Dec 19-20, 21 `ci` runs failed and
then passed on a plain re-run (same commit). Each cause is fixed at its root,
not with retries or longer sleeps:

| Seen | Test | Cause | Fix |
|---|---|---|---|
| 8x | remix-e2e: Gus's phone tab bar missing after the world step | not found yet (never locally, even under 6 busy loops) | the failure now prints the page's URL, width, shell and text, and any page error or crash |
| 1x (and the coordinator's "second publish 60-70 s") | remix-e2e publish | publish read each file with two `git` processes (rev-parse plus cat-file), about 600 in all: 58 s of blocked event loop on a busy 4-core machine | `GameStore.snapshot`: resolve once, `ls-tree` once, `git cat-file --batch` in calls of at most 32 MiB; publish refuses (409) if the version moved between its two reads; publish (key scan, licences, checks, cover) and the remix licence check use it (58 s to about 14 s under load; remix over 20 s to about 9 s) |
| 2x | gamehost reconnect (kick, deliberate leave) | mp-smoke's CI driver rewrote `state.json` in place every 0.25 s, so a test could read half a file; the second failure was the first one's leftover processes | write to `.tmp`, then rename, as the kits' driver already did |
| 4x | worlds identity (two Sams, second connection) | the same half-written file, and "apart" was unsound: both Sams spawn on one row 240 px apart, and a walk to the right that a busy server cut short could end on the other's spot | mp-smoke walks down (only ever away from the stander); "done walking" is a position still for 1 s, not a 3 s sleep |
| 3x | livereload "restart to a build that listens, then dies" | "everyone back" waited for Ana and Ben only, then asserted Cy too | the wait includes all three members on the server and every friend connected |
| 1x | world-e2e restart: everyone where they stood | "standing still" was velocity 0, but a hero riding a moving platform has none of its own (Cy at y 253 on the vertical platform, on the floor after the restart: platforms start again from their origin) | still means the same position for 1 s on the server; a hero that moves steps off first |
| 1x | world-e2e "no live critter in Cy's window" | unknown (no live critter at all) | the failure now prints the server's and Cy's views |
| 1x | rebase-gate parse import | Godot segfaulted during `--import`, with its output thrown away | an engine crash, not a race: a failure now shows Godot's last 40 lines (its backtrace) |
| 2x (once on this PR) | persona driver tests | Chromium "Unable to capture screenshot" on the first step of a fresh page, 130 ms in: most likely asked before the page's first frame existed (never reproduced locally, even under load) | the driver waits for two animation frames (capped at 5 s) before each screenshot, and a failure says the page's URL, ready state and size |

**Reproduce a CI-only failure** before fixing it: run the suite beside busy
loops (`(while :; do :; done) &` four to six times on the 4-core sandbox).
That reproduced the slow publish on the first try; the reconnect and
identity runs pass 3 of 3 and 6 of 6 with the fixes under the same load.

## Timings

Measured from the GitHub API (jobs of each run: first job created to last
job completed; runner-minutes = sum of job run times; queue = longest wait
from job created to job started).

| | Jobs per run | Median wall | Median runner-min | Median queue | Slowest job |
|---|---|---|---|---|---|
| Before (30 green runs, Dec 17-18) | 33 | 20.6 min | 48.6 | 10.2 min | `test` 15.9 min |
| After, full PR (run [50204611353](https://github.com/Confluence-mgmt/BuildParty/actions/runs/50204611353), 15+ PRs queued) | 36 | 40.6 min (22 min of it queue) | 54.1 | 22 min | world-e2e 8.8 min; shards 6.2 / 8.0 / 7.1 |
| After, docs-only PR (run [50201307123](https://github.com/Confluence-mgmt/BuildParty/actions/runs/50201307123)) | 14 (9 skipped) | 8.5 min (mostly queue) | 1.6 | 2.3 min | test (py) 0.9 min |

Wall time with a saturated queue is mostly waiting, so compare run time on
the critical path: before, `test` alone ran 15.9 min; after, the cheap
jobs take about 1 min and the slowest heavy job 8.8 min, so about 10 min.
Runner-minutes per full PR rose 11% (48.6 to 54.1: shard setup and the
duplicated `make app-test-deps`), inside the brief's 20% bound; a docs-only
PR now costs 1.6 runner-minutes instead of 48.6, and a server- or web-only
PR skips the 25 per-game jobs (about 12 runner-minutes).

Before, per job (median minutes): test 15.9, world-e2e 7.5, remix-e2e 4.9,
image 4.2, party-e2e 2.8, check-local 0.8, screenshot 0.5, godot-test 0.5,
web-export 0.4, godot-import 0.3, lint 0.2, docs 0.2. Of the last 200 `ci`
runs, 97 were cancelled (85 PR, 12 main pushes).

## Runner cost options (Needs Mike)

No purchase and no settings change were made. Read on 2026-12-18 from
[GitHub's runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing),
[billing](https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions)
and [limits](https://docs.github.com/en/actions/reference/limits) pages, and
[Hetzner's price list](https://www.hetzner.com/cloud/general-purpose) and [GitHub plans](https://github.com/pricing).

- **Today:** the repo is public, so standard 2-core runners cost $0. The
  limit is concurrency: 20 jobs at once on the Free plan (40 Pro, 60 Team,
  500 Enterprise); the org's plan is not visible from here, and the measured
  ~10-minute queue fits the Free limit.
- **Load:** 88 PRs on Dec 17 (the first full day) and 391 `ci` runs, about
  4.4 runs per PR. PR rate this week: 88 + 6 by 01:00 Dec 18.
- **Larger runners** (Team or Enterprise plan; billed even on public repos):
  Linux 4-core $0.012/min, 8-core $0.022/min, 16-core $0.042/min. At
  54 runner-minutes per full run and ~200 full-run equivalents a day
  (391 runs, about half cancelled early), moving only `test` and the e2e
  suites (about 41 min per run) to 4-core is about
  41 x 200 x 30 x $0.012 = $2,950 a month; 8-core about $5,400. Godot's software renderer
  is mostly single-threaded, so expect well under 2x per job.
- **Self-hosted VM:** free in Actions minutes. A Hetzner CCX33 (8 dedicated
  vCPU, 32 GB) is EUR 118-141 a month and runs about 4 jobs at once; it
  needs Docker-in-Docker care and a public-repo safety rule (never run
  fork PRs on it).
- **Cheapest step first:** upgrading the org to Team ($4 per user a month)
  triples the concurrent job limit to 60 on the free standard runners.

## How to test it

- `python3 -m unittest tests.test_main_guard` (T-15i: holds, restarts,
  flake re-run, priority hand-over against a fake GitHub API, and the
  workflow wiring).
- `python3 -m unittest tests.test_ci_speed` (graph, concurrency, caches,
  filter rules, gate verdicts, shard coverage), plus the existing workflow
  tests in `tests/test_godot_ci.py`, `tests/test_ci_followups.py`,
  `tests/test_docs_process.py`.
- `printf 'docs/a.md\n' | scripts/ci/changes.py --event pull_request`
- `scripts/ci/test_shard.py --list 1`
- `python3 -m unittest tests.test_makefile_layout` and `make test-suites`

## Limits

- T-15i: a cancelled PR run still posts a red `ci` check (the gate job runs
  `if: always()`); the restart's green `ci` on the same head commit is newer
  and is the one the ruleset reads.
- T-15i: a PR pushed while main is red still starts its own run (it may be
  the fix); if it fails it restarts on green main with the others.
- T-15i: the fast checks catch docs, lint and python-suite breaks only; a
  red real-Godot suite on `main` holds after the full `ci` and one re-run
  (about 20-30 minutes).
- The 5 per-game jobs (25 jobs for 5 games) stay separate because tests pin
  their names; folding them into one would cut 20 jobs per run.
- A docs-only PR still takes one runner for about 2 minutes (shard `py`).
- The filter trusts the path rules; a new top-level folder runs everything
  until it is added to `changes.py`.

## Borrowed from

- T-97: [`git cat-file --batch`](https://git-scm.com/docs/git-cat-file#_batch_output)
  (many objects through one process, as libgit2-free tools such as
  `git-filter-repo` read blobs); write-then-rename for files another process
  polls (POSIX `rename` is atomic, the pattern of every editor's safe save);
  Playwright's "[auto-waiting and web-first assertions](https://playwright.dev/docs/actionability)"
  rule (wait for the state, never a fixed sleep).
- T-15i: GitHub's [merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merge-queue-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)
  and the "keep main green" practice behind Bors and Zuul (stop the queue
  when the target branch breaks, run the fix first, re-test everything on
  the fixed base). This repo is user-owned, so no merge queue: main-guard
  rebuilds the part that matters with the REST API
  ([cancel](https://docs.github.com/en/rest/actions/workflow-runs#cancel-a-workflow-run),
  [re-run failed jobs](https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run),
  [workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event),
  [`workflow_run`](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#workflow_run)).
  Re-running a failed job once before calling main red is the retry rule of
  flaky-test tooling such as GitHub's own re-run and Bazel's `--flaky_test_attempts`.
- GNU make manual: [appending to variables](https://www.gnu.org/software/make/manual/html_node/Appending.html)
  (`TEST_SUITES +=` per suite, the pattern of Linux's kbuild `obj-y +=`
  lists) and [secondary expansion](https://www.gnu.org/software/make/manual/html_node/Secondary-Expansion.html)
  (so `test:` can list suites defined below it).
- GitHub Actions docs: [concurrency](https://docs.github.com/en/actions/using-jobs/using-concurrency)
  (per-PR group, `cancel-in-progress` expression),
  [`needs` and job outputs](https://docs.github.com/en/actions/using-jobs/using-jobs-in-a-workflow),
  [matrix](https://docs.github.com/en/actions/using-jobs/using-a-matrix-for-your-jobs)
  (shards from a job output) and
  [actions/cache](https://github.com/actions/cache) (npm, Playwright, Godot).
- [docker/build-push-action](https://docs.docker.com/build/ci/github-actions/cache/)
  `type=gha` layer cache.
- [dorny/paths-filter](https://github.com/dorny/paths-filter): the method
  (glob rules over the PR's changed files, outputs per suite), reimplemented
  as `scripts/ci/changes.py` (see decision 0015e).
- The single required "gate" job that checks `needs.*.result`, from large
  monorepos (rust-lang/rust and Bevy's CI), and
  [re-actors/alls-green](https://github.com/re-actors/alls-green) (allowed
  skips by name), reimplemented as `scripts/ci/gate.py`.
