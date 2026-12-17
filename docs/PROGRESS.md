# Progress

Every PR updates this file. Workers: read this first, then your task file in
`docs/tasks/`.

## Done

| Task | What | PR |
|---|---|---|
| T-01 | Repo scaffold: CLAUDE.md, spec, tasks, hooks, CI `ci` gate, test skeleton | T1 scaffold PR |

## In progress

None.

## Next (M0 and M1)

| Wave | Task | Runs | Depends on |
|---|---|---|---|
| 2 | [T-02 Godot headless CI](tasks/T-02-godot-ci.md) | in parallel with T-03 | T-01 |
| 2 | [T-03 Vendor Summer skills, templates and Genex Godot plugin](tasks/T-03-vendor.md) | in parallel with T-02 | T-01 |
| 3 | [T-04 Hosted web preview per merge](tasks/T-04-preview.md) | in parallel with T-05 | T-02 |
| 3 | [T-05 Agent harness](tasks/T-05-harness.md) | in parallel with T-04 | T-02, T-03 |
| 4 | [T-06 Solo question flow writing GameSoul.md](tasks/T-06-question-flow.md) | in parallel with T-07 | T-03, T-05 |
| 4 | [T-07 Reviewer and playtester gates](tasks/T-07-gates.md) | in parallel with T-06 | T-02, T-05 |
| 5 | [T-08 End to end: idea to hosted playable game](tasks/T-08-e2e.md) | alone | T-04, T-06, T-07 |

M1 is done when Mike opens a hosted link on his phone and plays a game made
from one sentence.

## Notes for the next worker

- Required status check is named `ci` (the last job in
  `.github/workflows/ci.yml`). Add new jobs to its `needs:` list.
- The guard hook (`.claude/hooks/guard.py`) blocks pushes to main, force
  pushes, deleting tests, secrets files, and edits to `vendor/` and
  `.github/` unless your task file has an "Allowed protected paths" line.
  It finds your task from `$BP_TASK`, a `T-xx` in the branch name, or
  `.claude/current-task`.
- Branch protection on main: see "Repo settings" below.

## Repo settings

BRANCH_PROTECTION_STATUS
