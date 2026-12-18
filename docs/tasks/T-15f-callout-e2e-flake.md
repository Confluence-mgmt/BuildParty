# T-15f: fix the call-out sheet flake in the world e2e

- Wave: incident · Depends on: none · Milestone: M3 follow-up
- Allowed protected paths: none

## Goal

The `world-e2e` CI job failed on "Cy's call-out opened the sheet within 6
tries" (`app/web/tests/world-e2e/world.e2e.spec.ts`) in PRs that do not touch
the party web client (82 twice, 97, 104): 4 of about 60 runs on Dec 18. Every
failure has the same log: six tries, `sent` 0 each time, call-out mode
alternating on, off, on. The picker never got a click.

## Cause

The test aimed at the critter the WorldProbe fixture called "on screen". The
probe used the picker's `screen_pos_of`, which counts a point up to the pick
radius (56 viewport px = 112 window px at the e2e's 2x stretch) past the
window edge as on screen. That is right for picking (a click near the edge
may pick a node just outside) but wrong for aiming. When the critter walked
in that band past the right edge, Cy stopped walking and clicked outside the
game canvas: the picker never saw it, and the click blurred the canvas, so
the retry's Escape (pressed without focusing the canvas) was lost too and
the next C turned call-out mode off. That is the on, off, on pattern.

Proof: forcing the click 40 px past the right edge in a local run gives the
CI log line for line. CPU load is not the trigger: 9 local runs passed,
2 of them beside 6 and 10 busy loops. The product is not at fault: a person
cannot click outside the window, and the picker's tolerance is intended.

## Files

- `app/web/tests/world-e2e/probe-check.ts`: `critterTarget()`: click only a
  critter inside the window with a 40 px margin, else walk toward the
  nearest one.
- `app/web/tests/unit/callout-target.test.ts`: the CI geometry and the rules.
- `server/app/tests/world-e2e/fixtures/world_probe.gd`: reports every live
  critter's click point (`critters_at`, the centre of its body, not its
  feet), on or off screen, every frame in `window.__bpCritters`.
- The click itself is read and dispatched in one step inside the page
  (`clickCritter`): with Playwright round trips between the read and the
  click, a walking critter under CPU load had moved off the point and the
  click picked the block beside it.
- `app/web/tests/world-e2e/world.e2e.spec.ts`: `calloutCritter` waits on the
  game's state, not retries: call-out mode on before the click; the click
  inside the canvas; the picker took it (mode off, one more sent) before the
  party tab must open the sheet. A click the picker did not take fails at
  once with the probe. Retries remain only for a click that picked a spike or
  block instead of the critter (Cancel, as a person would).
- `docs/features/live-world.md`, `docs/features/call-outs.md`,
  `docs/progress/T-15f.md`.

## Acceptance checks (each becomes a test or CI step, written first)

- Unit test: a critter in the band past the edge is not a click target
  (failed before `critterTarget` existed).
- `make world-e2e` passes 3 times in a row locally, once beside 6 busy loops.
- No test is skipped, deleted or loosened; a lost call-out still fails;
  `ci` green.

## Out of scope

- The picker's scripted mode (`--callout-object`) can call out a node up to
  the pick radius off screen (its marker is clamped). It is only used by CI's
  scripted call-out check, which asserts the object id, not the screenshot.
