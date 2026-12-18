# T-15g: fix main's red CI graph test (incident, small)

- Wave: incident · Depends on: none · Milestone: M3 follow-up
- Allowed protected paths: .github/workflows/

## Goal

Main has been red in `make test` shard 1 since T-15e (PR 95) and T-54
(PR 83) merged side by side: `tests/test_ci_speed.py` fails two tests on
main itself, which blocks every open PR.

1. `JobGraphTest.test_gate_name_and_needs_unchanged`: the `worker-eval` job
   (T-54) is in the `ci` gate's `needs` but not in the job graph T-15e
   expects: it does not wait for `docs`, `lint` and the change filter.
2. `ChangesTest.test_no_code_reads_a_docs_only_path`:
   `tools/worker-eval/src/paths.ts` reads `docs/spend-log.md`, which the
   change filter treats as docs-only (so a PR touching it would skip suites
   that read it).

## Files

- `.github/workflows/ci.yml`: `worker-eval` needs `docs`, `lint`, `games`.
- `scripts/ci/changes.py`: drop `docs/spend-log.md` from the docs-only list.
- `tests/test_ci_speed.py`: `worker-eval` joins the job lists (always runs,
  like `roblox`; not skippable).
- `docs/features/ci.md`, `docs/progress/T-15g.md`.

## Acceptance checks (each becomes a test or CI step)

1. The `ci` gate needs every job, `worker-eval` included, and `worker-eval`
   needs `docs`, `lint` and `games`.
2. No code reads a path the change filter calls docs-only; a PR changing
   `docs/spend-log.md` runs every suite.
3. `python3 -m pytest tests/test_ci_speed.py` passes; no test removed or
   weakened.

## Out of scope

- Making `worker-eval` skippable on docs-only PRs (it is about 3 minutes).
