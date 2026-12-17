# T-01: Scaffold the repo

- Wave: 1 · Depends on: none · Milestone: M0 · Status: done
- Allowed protected paths: .github/, vendor/

## Goal

Lay down the repo skeleton and guardrails so later unattended workers stay
on track. No product code.

## Files

`CLAUDE.md`, `docs/` (spec, PROGRESS, tasks, decisions), `.claude/`
(agents, skills README, settings.json, hooks), `.github/workflows/ci.yml`,
`vendor/` README and LICENSES.md, `app/`, `server/`, `games/`, `tests/`,
`Makefile`, lint configs.

## Acceptance checks

- Layout exists; CLAUDE.md is about 80 lines or fewer and has every rule
  (`tests/test_repo_layout.py`).
- CI runs green and the required check is named `ci`.
- Hooks block a push to main, force pushes, deleting tests, secrets files and
  protected-path edits (`tests/hooks/test_guard.py`).
- PROGRESS.md lists T-01 done and T-02 to T-08 with waves 2 to 5.
- Branch protection on main requires PRs and the `ci` check, no force
  pushes, or the PR says why it could not be set.

## Out of scope

Any Godot project, server code, assets or API keys.
