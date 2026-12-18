# T-15e: make CI fast and stop wasted runs

- Wave: 4j (M3 follow-up) · Depends on: none (runs alongside T-15d) · Milestone: M3
- Allowed protected paths: .github/workflows/

## Goal

13 open PRs each run about 25 minutes of real-Godot jobs (33 jobs per run),
the runners are saturated, and cheap failures (docs, lint) are found only
after the expensive suites have used a runner. Make `ci` faster per PR, stop
superseded runs, and skip suites a PR cannot affect, without changing the
required `ci` check or any test code.

## Files

- `.github/workflows/ci.yml`, `.github/workflows/harness-live.yml`: the
  concurrency and job-graph parts only.
- `scripts/ci/changes.py` (new): which suites a PR needs, from its changed files.
- `scripts/ci/gate.py` (new): the `ci` gate's verdict from the job results.
- `scripts/ci/test_shard.py` (new): runs one shard of `make test`.
- `tests/test_ci_followups.py`: its "job uses Godot" heuristic also skips
  `changes.py` and `gate.py` (file lists and job results, not Godot), as
  T-15c did for `apt-install.sh`. No job checked before stops being checked.
- `tests/test_ci_speed.py` (new).
- `docs/features/ci.md` (new), `docs/decisions/` (one new decision),
  `docs/launch.md` (one "Needs Mike" entry), `docs/progress/T-15e.md`.

## Acceptance checks (each becomes a test or CI step, written first)

1. Pull request runs share one group per PR and cancel in progress; push,
   dispatch and harness-live runs are never cancelled mid-way.
2. docs, lint and the change filter run first; every Godot, compose and
   `make test` job `needs:` them, and the `ci` gate still needs every job.
3. A docs-only PR skips the Godot and compose suites and `ci` is green; a
   push to main runs every suite; the gate passes a skipped job only when
   the filter said it was not needed.
4. Godot, export templates, npm, Playwright browsers and Docker layers are
   cached.
5. `make test` runs in shards whose targets add up to exactly `make test`.
6. Before and after timings in `docs/features/ci.md`; runner cost entry
   under "Needs Mike" in `docs/launch.md`.

## Out of scope

Test code and flake fixes (T-15d), branch ruleset or Actions settings, any
purchase, the merge queue (not enabled).
