# T-15h: stop Makefile merge conflicts between PRs (incident, small)

- Wave: incident · Depends on: none · Milestone: M3 follow-up
- Allowed protected paths: none

## Goal

Green PRs keep losing their CI run to merge conflicts, not to "out of date"
(main does not require branches to be up to date). PR 76 (T-50) lost 4 of
its 7 green runs to conflicts on the same two Makefile lines: the single
`.PHONY:` line and the `test:` suite list, which every PR that adds a test
suite edits. Make adding a suite touch no shared line, and write down when a
worker should merge main.

## Files

- `Makefile`: one `.PHONY: <target>` line above each target; each suite of
  `make test` registers itself with `TEST_SUITES += <suite>` next to its own
  definition; `test:` reads `$(TEST_SUITES)`; `make test-suites` prints them.
- `scripts/ci/test_shard.py`: read the suite list from `make test-suites`.
- `tests/test_makefile_layout.py` (new), `tests/test_ci_speed.py`,
  `tests/test_web_client.py`: read the suite list the new way.
- `docs/features/ci.md`, `docs/progress/T-15h.md`.

## Acceptance checks (each becomes a test or CI step)

1. No `.PHONY:` line names more than one target, and every target of the
   old `.PHONY:` line is still phony.
2. The `test:` rule names no suite; every suite has its own
   `TEST_SUITES += <suite>` line within its target's block.
3. `make test` runs the same set of suites as before, and the shard script
   assigns each one to the same shard (shards 1+2+3 = `make test`).
4. `docs/features/ci.md` says: merge main only when GitHub reports the PR
   as conflicting (or a needed fix landed on main), never just because
   main moved.

## Out of scope

- The "merge queue" Needs Mike row exists only on PR 76's branch, not on
  main: the T-50 worker drops it there (merge queues need an org-owned repo).
- Making other docs indexes conflict-free (T-49b covers them).
