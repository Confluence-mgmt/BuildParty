# 0002: Godot version, test runner and CI layout

- Status: accepted
- Date: 2026-12-17
- Decided by: T-02 worker (Mike's rule: make reasonable choices, mark guesses)

## Context

Every game-facing PR must prove, with no human, that a Godot game imports,
passes its tests, exports to the web and renders. Later tasks (T-03 Summer
templates, T-04 hosted preview, T-07 gates) depend on one pinned engine.

## Decision

| Item | Choice | Pinned in |
|---|---|---|
| Engine | **Godot 4.6.3-stable** (official Linux x86_64 build plus export templates) | `scripts/ci/godot-version` |
| Renderer | GL Compatibility (`gl_compatibility`, OpenGL 3 / WebGL 2) | each game's `project.godot` |
| Web export | "Web" preset, single-threaded (`variant/thread_support=false`), so no COOP/COEP headers are needed to host it | each game's `export_presets.cfg` |
| Test runner | **GUT 9.6.1** (MIT, bitwes/Gut), run from the CLI with JUnit output | `scripts/ci/gut-version` |
| Screenshot | Main scene under xvfb with Mesa software OpenGL, viewport saved after 2 s by `scripts/ci/screenshot.gd` | `scripts/ci/screenshot.sh` |

Why 4.6.3 and not the newest: Godot 4.8 shipped on 2026-12-10 and 4.7.2 is
the current 4.7 patch. Summer Engine's templates (vendored in T-03) track
4.6.x, and GUT 9.6.x is the release documented for 4.6. Pinning 4.6.3 keeps
the borrowed templates and the test runner on the engine they were made for.
Moving to 4.8 is a one-line change to `scripts/ci/godot-version` plus a CI
run; propose it as its own task once T-03 lands.

Why GUT over gdUnit4: MIT, pure GDScript (no C# or plugin build), a plain
CLI entry point (`addons/gut/gut_cmdln.gd`) with JUnit XML and exit codes.

## How it is wired

- `scripts/ci/check.sh games/<name>` runs import, tests, web export and
  screenshot in order, exactly as CI does. Outputs go to `build/ci/<name>/`.
- CI (`.github/workflows/ci.yml`) finds every `games/*/project.godot` and runs
  the jobs `godot-import`, `godot-test`, `web-export` and `screenshot` once per
  game. All feed the required `ci` gate. A new game needs no CI change.
- Godot and the Web templates are cached by `actions/cache`, keyed on the
  version file. GUT is downloaded into `games/<name>/addons/gut/` (gitignored)
  rather than committed, so it is a pinned tool dependency like an npm
  package, not borrowed source that would belong in `vendor/`.
- Downloads come from the official GitHub release URLs and are checked
  against the SHA-256 pins in `scripts/ci/checksums.sha256` (T-05b); a
  mismatch or a missing pin fails the install.

## Consequences

- Games must use the GL Compatibility renderer to get a CI screenshot and a
  web build. Forward+ games are out until we add a GPU runner.
- Any game folder with a `tests/` directory gets GUT tests run; one without
  is skipped by the test step but still imported, exported and screenshotted.
