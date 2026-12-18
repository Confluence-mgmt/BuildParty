# Docs process

## What it does

Keeps the shared docs indexes free of merge conflicts and checks them in
about a minute. Every PR used to append to the last lines of
`docs/tasks/README.md`, `docs/decisions/README.md` and `docs/PROGRESS.md`,
so parallel PRs conflicted (PR 77 twice) and each conflict was found only
after a ~25-minute `ci` run (T-49b, decision
[0049b](../decisions/0049b-docs-indexes.md)).

The rules for every worker:

- Write progress in your own `docs/progress/T-xx.md`. `docs/PROGRESS.md` is
  generated from `docs/progress/`; never hand-edit it. CI fails a PR that
  changes code but not its own progress file (T-49c).
- Insert task and decision index lines in sorted position by number, never
  at the end of the file.
- Run `make docs-fix` before pushing and after every merge of main.

## How it works

- `docs/progress/T-xx.md`: one file per task, starting with
  `## T-xx: title`, then `### Done`, `### In progress`, the task's own
  sections and `### Notes for the next worker`. Links are relative to
  `docs/progress/` (`../tasks/...`). Items that belong to no task are in
  `docs/progress/open-items.md`, one `##` heading each.
- `scripts/gen-progress` (wrapper for `node scripts/docs/docs.mjs
  gen-progress`, no dependencies) writes `docs/PROGRESS.md`: a "generated, do
  not edit" header, then each task file in task-number order (T-02, T-02b,
  T-10), then `open-items.md`, with links rewritten for `docs/`.
- `node scripts/docs/docs.mjs check` (`make docs-check`) fails, naming the
  file and line, when: an index run of `- [name](name): title` lines is out
  of order (number, then letter suffix, then name); a line is duplicated; an
  index line links a missing file; a task or decision file has no line; a
  progress file is not named `T-xx.md` or `open-items.md`; or
  `docs/PROGRESS.md` differs from the generator's output. It prints the fix
  command.
- Pairing (T-49c): the check also fails when a task file
  (`docs/tasks/T-xx-*.md`) has no `docs/progress/T-xx.md`, or a progress
  file has no task file. Exceptions: `open-items.md`, and a task file whose
  `- Status:` header line says `folded into T-yy` (T-04b, folded into
  T-04); a mention in prose does not exempt a task. Footnote definitions
  (`[^1]: text`) are left alone by the link rewrite.
- Task prefixes (T-49c): `TASK_PREFIXES` in `scripts/docs/docs.mjs`
  (`["T", "UI"]`) is the only list; it drives task and progress file names,
  index order (all T tasks, then all UI tasks), pairing and the PR check. A
  new prefix such as `RS` or `AL` is a one-line change there.
- `make docs-fix` (`docs.mjs fix`) sorts each index run, drops duplicates,
  adds a line for each unlisted file (its top-level heading as the text) and
  regenerates `docs/PROGRESS.md`. Running it twice changes nothing.
- Link rewrite: progress files link relative to `docs/progress/`; the
  generator rewrites inline links, angle-bracket links
  (`[a](<../x y.md>)` to `[a](<x y.md>)`) and reference definitions
  (`[t]: ../tasks/x.md` to `[t]: tasks/x.md`) for `docs/`. URLs, `#anchors`,
  `/absolute` paths and code (fenced or inline) are left alone.
- PR check (T-49c): `node scripts/docs/docs.mjs pr-check --base B --head H
  --branch .. --title .. --labels ..`, run by the `docs` job on pull
  requests only (step "PR touches its own progress note", `fetch-depth: 0`,
  base `HEAD^1` and head `HEAD^2` of the PR merge commit). If the PR changes
  any file outside `docs/`, it must add or change `docs/progress/<id>.md`
  (a deletion or rename away does not count). Every touched path counts as
  "outside docs/" with renames split into delete plus add, so moving code
  into `docs/` or a type change is still code. The id comes from the
  branch name (`T-02` or `t02`, the guard hook's rule plus a word
  boundary), a `BP_TASK=T-xx` line in a commit
  message, or the PR title; any of them can name the note. It fails with a
  one-line `Fix:`. The `no-progress` label or `[no-progress]` in the title
  skips it (pure dependency bumps); the skip is printed and written to the
  job summary. PR text reaches the script through `env`, never the shell.
- `.gitattributes` marks both indexes and `docs/PROGRESS.md` `merge=union`:
  when two branches insert at the same spot, a local `git merge` keeps both
  lines instead of conflicting, and `make docs-fix` restores the order.
- CI: the `docs` job in `.github/workflows/ci.yml` runs only
  `make docs-check` and the docs tests (node and python, no Godot, Docker or
  apt), with `timeout-minutes: 2`. It is in the `ci` gate's `needs` (as every
  job is), so the required `ci` check covers it with no ruleset change, and
  `make test` runs it too (`tests/test_docs.py`).

## How to test it

- `make docs-check`, or `python3 -m unittest tests.test_docs tests.test_docs_process -v`.
- `tests/test_docs_process.py` builds a fixture docs tree and checks that the
  check fails on an unsorted task or decision index, a hand-edited or stale
  `PROGRESS.md`, a task or decision missing from its index, a dead index
  link, a duplicate line and a misnamed progress file; that `make docs-fix`
  repairs all of it and is idempotent; the generator's order, header and
  link rewriting; and, in a temp git repo, that two branches which each add a
  task line at the same spot and a progress file both merge into main with
  no conflict (and that the same merge conflicts without `.gitattributes`).
- T-49c tests in the same file: `PrCheckTest` (temp git repo: a code-only
  PR fails, then passes once its note changes; another task's note, a
  deleted or renamed note, code moved into `docs/`, a type change,
  `BP_TASK=T-02bfoo` and a PR with no id fail; docs-only, `BP_TASK=`, title,
  UI and guard-style branch ids pass; `no-progress` label and title tag
  skip and log), `PairingTest`, `LinkRewriteTest`, `PrefixTest` (adding
  `RS` to the list is the only change needed) and a ci.yml check that the
  step runs on pull requests only and takes PR text through `env`.

## Limits

- GitHub's own PR merge (the button and auto-merge) does not apply merge
  attributes ([community discussion 9288](https://github.com/orgs/community/discussions/9288)).
  Sorted insertion is what keeps GitHub merges clean: two PRs only touch
  the same lines when their numbers are neighbours. If GitHub still reports
  a conflict, merge main locally (union applies), run `make docs-fix`, push.
- A local union merge of `docs/PROGRESS.md` can drop or misorder lines.
  Never commit that result: run `make docs-fix`, which rebuilds it from
  `docs/progress/` (the check fails until you do).
- New tasks in one wave get consecutive numbers (T-53, T-54), so their index
  lines and progress sections are neighbours and can still conflict in a
  GitHub merge. Follow-up proposal: a workflow that merges main into an open
  PR and runs `make docs-fix` when only docs files conflict.
- Two PRs whose progress files are neighbours in task order can still touch
  adjacent lines of the generated `PROGRESS.md`; the same local merge plus
  `make docs-fix` fixes it.
- `docs/README.md` (feature list), `docs/launch.md` and `docs/debug-log.md`
  are still shared files; they change less often and are out of scope here.
- The PR check reads the PR's text when the run starts. The workflow does
  not re-run on a label or title edit, so after adding `no-progress` or
  fixing the title, re-run the `docs` job (or push).
- A branch whose random suffix looks like a task id (`thread-12`) gives an
  extra candidate id; it can't make a PR pass without that task's note.
- `.claude/hooks/guard.py` still recognises only `T-` ids.
- The link rewrite only touches reference definitions at the start of a
  line (up to 3 spaces): one inside a blockquote or list item
  (`> [r]: ../x.md`) is not rewritten, so use an inline link there.
- The `- Status: ... folded into T-yy` marker must sit on one line, and
  T-yy must be an existing task file.
- Ids from branches, titles and `BP_TASK=` take one letter suffix (T-02b);
  zero padding doesn't matter (`T-2` finds `T-02.md`).
- The `ci` gate still waits for every job, so a green `docs` job does not
  make the whole PR green sooner; it only makes a docs failure visible early.

## Borrowed from

- The PR check (T-49c): the Changesets bot and `changeset status`, which
  fail a PR that has no changeset, and towncrier `check`, which fails a
  branch with no news fragment; the `no-progress` skip mirrors Changesets'
  empty changeset and towncrier's skip label. Pairing and the title as an
  id source have no outside source: see decision
  [0049c](../decisions/0049c-progress-note-gate.md).

- The news-fragment pattern: towncrier (one file per change in a fragments
  folder, the changelog generated from them; used by pip and Twisted) and
  Changesets (one `.changeset/*.md` file per change, consumed into the
  changelog; the Changesets monorepo tool). Here: one `docs/progress/T-xx.md`
  per task and a generated `docs/PROGRESS.md`.
- git's built-in union merge driver (`merge=union` in
  [gitattributes](https://git-scm.com/docs/gitattributes), "Built-in merge
  drivers": take lines from both versions; the docs warn the order is not
  kept, which is why `make docs-fix` re-sorts afterwards).
