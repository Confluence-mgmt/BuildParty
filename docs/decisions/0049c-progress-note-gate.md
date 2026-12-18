# 0049c: CI requires each PR's own progress note

- Task: [T-49c](../tasks/T-49c-progress-note-gate.md) · Builds on [0049b](0049b-docs-indexes.md)

## Context

Rule 8 (one `docs/progress/T-xx.md` per task) was enforced only by the
reviewer checklist, and it had already drifted: `T-04b` had no progress file
and `T-27b` had no task file (spot-check of PR 86).

## Decision

- **PR check in the `docs` job** (pull requests only): a PR that changes any
  file outside `docs/` must add or change `docs/progress/<its id>.md`, or the
  job fails with a one-line fix. Borrowed from the Changesets bot /
  `changeset status` and towncrier `check`.
- **Where the id comes from:** the branch name (the guard hook's rule in
  `.claude/hooks/guard.py`, plus a leading word boundary and any number of
  digits, so `thread-4nokap` gives no id),
  `BP_TASK=T-xx` in a commit message, or the PR title. The title is added
  because cloud workers' branches are `claude/project-thread-*` with no id,
  and CLAUDE.md rule 4 already puts the id in the title. Any of them may
  name the note; the first names it in the fix message. Justification
  (no outside source): it reuses ids the repo already requires.
- **Escape hatch:** the `no-progress` label or `[no-progress]` in the title,
  for pure dependency bumps; the skip is printed and written to the job
  summary. (Same idea as Changesets' empty changeset and towncrier's
  skip label.)
- **Pairing:** every task file has a progress file and every progress file
  a task file; `open-items.md` and task files that say "folded into T-yy"
  are the exceptions. Justification: a pair is what makes the PR check
  meaningful (a note with no task has no id to check against).
- **What the diff is:** on `pull_request`, actions/checkout checks out
  `refs/pull/N/merge`, whose first parent is the base tip and whose second
  is the PR head ([GitHub docs, "Events that trigger workflows",
  pull_request](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#pull_request)),
  so `HEAD^1...HEAD^2` is exactly the PR's changes; `fetch-depth: 0`
  fetches the history that diff and the commit messages need.
- **Every touched path counts, notes only when added or modified:** the
  diff uses `--no-renames` with no status filter for "outside docs/", so
  moving code into `docs/` or turning a file into a symlink still counts
  as code. Notes count only with status A or M: deleting or renaming away a
  note is not writing one. Justification: closes the bypasses the review
  found.
- **Link rewrite:** reference definitions and `<...>` destinations are the
  two other link-destination forms in the
  [CommonMark spec](https://spec.commonmark.org/0.31.2/#link-reference-definitions)
  (link reference definitions, link destinations); footnote definitions
  (`[^1]:`, a GFM extension) are text, not links, and are skipped.
- **The "folded into" marker:** only the task file's own `- Status:`
  header line, `folded into <prefix>-<n>`, exempts it, so a mention of
  another task in prose can't. Justification: the header already carries
  Wave and Depends on, and T-04b's notes really live in T-04's file.
- **One prefix list:** `TASK_PREFIXES` in `scripts/docs/docs.mjs` (`T`, then
  `UI`); a new prefix (RS-, AL-) is one line there.

## Consequences

Every task PR, incident tasks included (T-15d), edits its own progress file.
Docs-only PRs need nothing. The workflow's triggers are unchanged, so a
label or title edit after the run needs a re-run of the `docs` job.
