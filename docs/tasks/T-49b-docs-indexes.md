# T-49b: conflict-free docs indexes and a fast docs check

- Wave: m7 · Depends on: T-49 (PR 73, merged) · Milestone: M7
- Allowed protected paths: .github/workflows/

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-49b.

## Goal

Every PR used to append to the last lines of `docs/tasks/README.md`,
`docs/decisions/README.md` and `docs/PROGRESS.md`, so parallel PRs
conflicted on the same lines (PR 77 conflicted twice), and each conflict was
only found after a full ~25-minute `ci` run. Remove the shared append points
and fail fast.

## Files

- `docs/progress/` (new), `docs/PROGRESS.md` (becomes generated),
  `scripts/gen-progress` and `scripts/docs/` (generator, sorter, check)
- the T-49 docs check (`tests/test_docs.py`), new `tests/test_docs_process.py`
- `.github/workflows/ci.yml`: one new `docs` job only; the `ci` job is unchanged
- `.gitattributes`, `Makefile` (`docs-check`, `docs-fix`)
- `docs/features/docs-process.md`, CLAUDE.md (docs section only),
  `.claude/agents/reviewer.md` (docs checklist), `docs/launch.md` "Needs Mike"

## Do

1. Split `docs/PROGRESS.md` into `docs/progress/T-xx.md`, one per task,
   keeping the content; open items not tied to a task go in
   `docs/progress/open-items.md`, one heading per item. `scripts/gen-progress`
   (node, no new dependencies) rebuilds `docs/PROGRESS.md`: a "generated, do
   not edit" header, then the files in task-number order.
2. Sort `docs/tasks/README.md` and `docs/decisions/README.md` by number. The
   docs check fails on an index out of order, or a PROGRESS.md that is not
   the generator's output, and prints the fix command (`make docs-fix` runs
   the generator and the sorter).
3. A `docs` CI job: only the docs check (index links, order, generated
   PROGRESS) on ubuntu, no Godot or Docker, under 2 minutes. The check also
   stays inside `ci` (`make test`), so no repo settings change is needed.
4. `.gitattributes` `merge=union` for the two README indexes (and the
   generated PROGRESS.md); the sorter and generator fix the result.
5. CLAUDE.md and the reviewer docs checklist: write progress to
   `docs/progress/T-xx.md`; insert index lines in sorted position; run
   `make docs-fix` before pushing.

## Acceptance checks (each becomes a test or CI step, written first)

- The check fails on an unsorted index, on a hand-edited PROGRESS.md, and on
  a task file missing from the index.
- It passes after `make docs-fix`.
- Two branches that each add a task line and a progress file both merge
  cleanly into main (scripted test, git in a temp repo).
- The `docs` job finishes in under 2 minutes (`timeout-minutes: 2`).
- `docs/progress/T-49b.md` exists; `docs/features/docs-process.md` is written.

## Out of scope

- Restructuring the `ci` job or making `docs` a required check (a ruleset
  change; parked in `docs/launch.md` "Needs Mike" as optional).
- Splitting other shared files (`docs/README.md` feature list, debug log).
