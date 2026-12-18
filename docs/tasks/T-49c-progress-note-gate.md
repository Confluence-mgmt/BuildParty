# T-49c: CI requires each PR's own progress note; safe link rewrite

- Wave: m7 · Depends on: T-49b (PR 86, merged) · Milestone: M7
- Allowed protected paths: .github/workflows/ (the `docs` job's PR-diff step only)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-49c.

## Goal

Rule 8 says every task writes `docs/progress/T-xx.md`, but only the reviewer
checklist enforces it: `T-04b` has no progress file and `T-27b` has a
progress file but no task file. The `PROGRESS.md` generator also leaves
reference-style (`[t]: ../tasks/x.md`) and angle-bracket
(`[a](<../x y.md>)`) links relative to `docs/progress/`, so they would break
(spot-check of PR 86, gaps 1, 2 and 4).

## Files

- `scripts/docs/docs.mjs`, `tests/test_docs*.py`
- `.github/workflows/ci.yml`: the `docs` job's step that reads the PR's
  changed files (and its checkout depth) only
- `docs/features/docs-process.md`, `docs/progress/T-49c.md`,
  `docs/decisions/0049c-progress-note-gate.md`
- pairing fixes: `docs/progress/T-04b.md`, `docs/tasks/T-27b-*.md`

## Do

1. **The PR touches its own note.** In the `docs` job, on pull requests
   only, take the task id from the branch name, `BP_TASK=T-xx` in a commit
   message or the PR title (the guard hook's way, plus the title CLAUDE.md
   rule 4 requires). Fail if the PR changes anything outside `docs/` but does
   not add or change `docs/progress/<id>.md`; print the fix in one line.
   An `no-progress` label or `[no-progress]` title tag skips it (pure
   dependency bumps), and the skip is logged. Incident tasks (T-15d) count.
2. **Task and progress files pair up.** Every `docs/tasks/T-xx-*.md` has a
   `docs/progress/T-xx.md` and every progress file has a task file.
   Exceptions: `open-items.md`, and a task file that says "folded into T-yy".
   Fix T-04b and T-27b.
3. **Safe link rewrite** of reference-style definitions and angle-bracket
   links as well as inline links, with tests for each.
4. **Prefixes in one place:** the task prefixes (T-, UI-) are one config
   list, so RS- or AL- is a one-line change. Document it.

## Acceptance checks (each becomes a test or CI step, written first)

- A code-only PR with no progress change fails the PR check, and passes
  once `docs/progress/T-xx.md` changes; a docs-only PR and a
  `[no-progress]` PR pass (the skip is logged).
- A reference link and an angle-bracket link in a progress file still
  resolve in `PROGRESS.md`.
- A task file with no progress file fails, a progress file with no task file
  fails, and the "folded into" exception passes.
- The `docs` job runs the PR check on pull requests only.

## Borrowed from

- Changesets bot / `changeset status`: fails a PR that has no changeset.
- towncrier `check`: fails a branch that has no news fragment.

## Out of scope

- Teaching `.claude/hooks/guard.py` the UI-/RS- prefixes (not owned here).
- Re-running `ci` when a label is added (the workflow's triggers stay as they are).
