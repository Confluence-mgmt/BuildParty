# T-02: Godot headless CI

- Wave: 2 · Depends on: T-01 · Milestone: M0
- Allowed protected paths: .github/workflows/

## Goal

CI can import, test, web-export and screenshot a Godot 4.x project headless,
and every game-facing PR gets a screenshot.

## Files

Names follow the T-02 brief (they replace the first draft's `games/hello`,
`scripts/godot/` and `0002-godot-test-runner.md`).

- `.github/workflows/ci.yml`: replace the `godot` TODO job with
  `godot-import`, `godot-test`, `web-export` and `screenshot`, run per game
  folder; keep them in the `ci` job's `needs:`.
- `games/smoke/`: a minimal Godot 4.x project (one scene, a moving sprite,
  one input action).
- `games/smoke/tests/`: GUT unit tests; runner and version recorded in
  `docs/decisions/0002-godot-version.md`.
- `scripts/ci/`: helper scripts (install, import, test, export, screenshot,
  `check.sh` that runs them all).

## Acceptance checks

- CI installs a pinned Godot 4.x headless build (cache it).
- `godot --headless --import` on `games/smoke` exits 0 with no errors in the log.
- The GDScript test runs and passes; a deliberately failing test fails CI
  (prove once in the PR, then revert).
- A web export of `games/smoke` is produced and uploaded as an artifact.
- A screenshot of the running scene is taken headless (xvfb or Godot's
  movie writer) and uploaded; the PR shows it (artifact link or comment).
- Total Godot job time under 10 minutes on a cold cache.
- `scripts/ci/check.sh games/smoke` reproduces the CI result locally.

## Out of scope

Hosting the web build (T-04), borrowed templates (T-03), any gameplay.
