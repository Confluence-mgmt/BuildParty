# T-03: Vendor Summer skills and templates plus the Genex Godot plugin

- Wave: 2 · Depends on: T-01 · Milestone: M0
- Allowed protected paths: vendor/, .claude/skills/

## Goal

Bring in the borrowed building blocks unchanged, with licenses, so later
tasks build on them.

## Files

- `vendor/summer/`: skills and the 18 Godot templates from
  github.com/summerengine/summer (MIT), pinned commit.
- `vendor/genex/`: the Godot plugin from github.com/genex-games/genex-desktop
  (MIT), pinned commit. The Loop itself comes in T-05.
- `vendor/opengame/`: the Debug Skill from github.com/leigest519/OpenGame
  (Apache 2.0), pinned commit.
- `vendor/LICENSES.md`: one row per source (name, URL, commit, license,
  what we use).
- `.claude/skills/`: links or thin wrappers to the vendored skills we use
  first (brainstorm-game, Godot basics, debug).
- `scripts/vendor/sync.sh`: re-fetch a source at a given commit.

## Acceptance checks

- Every vendored folder has its upstream LICENSE file and a LICENSES.md row
  (a test checks both).
- A license check fails CI if a vendored folder has no allowed license
  (MIT, Apache 2.0, BSD).
- One Summer template imports headless in CI using T-02's Godot job (if T-02
  is not merged yet, add the test and mark it as waiting on T-02 in PROGRESS).
- Vendored code is byte-identical to the pinned upstream commit (sync script
  check).

## Out of scope

Changing borrowed code, the Genex Loop port (T-05), the question flow (T-06).
