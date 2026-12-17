# T-02: Godot headless CI

- Wave: 2 · Depends on: T-01 · Milestone: M0
- Allowed protected paths: .github/workflows/

## Goal

CI can import, test, web-export and screenshot a Godot 4.x project headless,
and every game-facing PR gets a screenshot.

## Files

- `.github/workflows/ci.yml`: replace the `godot` TODO job; keep it in the
  `ci` job's `needs:`.
- `games/hello/`: a minimal Godot 4.x project (one scene, one GDScript).
- `games/hello/tests/`: a GDScript unit test (GUT or gdUnit4, pick one and
  record it in `docs/decisions/0002-godot-test-runner.md`).
- `scripts/godot/`: helper scripts (import, test, export, screenshot).

## Acceptance checks

- CI installs a pinned Godot 4.x headless build (cache it).
- `godot --headless --import` on `games/hello` exits 0.
- The GDScript test runs and passes; a deliberately failing test fails CI
  (prove once in the PR, then revert).
- A web export of `games/hello` is produced and uploaded as an artifact.
- A screenshot of the running scene is taken headless (xvfb or Godot's
  movie writer) and uploaded; the PR shows it (artifact link or comment).
- Total Godot job time under 10 minutes on a cold cache.

## Out of scope

Hosting the web build (T-04), borrowed templates (T-03), any gameplay.
