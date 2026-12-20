# Call-outs

## What it does

A friend points at something in the live world (C key or long-press), says
what is wrong, and the call-out becomes a task in the right lane. The owner's
buddy is told, and the friend hears "Fixed, take a look!" once the fix is
live.

## How it works

- In the game: `games/_shared/callout/` (copied to each kit as
  `addons/bp_callout`): pick, screenshot with a marker, sent to the web shell.
- Router `server/agents/callout/src/` (`router.ts`: object to scene file to
  lane by Board path claims, then history, else the Director; `model.ts`:
  Sonnet vision drafts title and acceptance; `shots.ts`: checks the image).
  The model writes 1 to 3 checks of the asked change. `focusChecks` (T-96)
  drops regression-style checks ("still", "no other", "unchanged", "as
  before", "doesn't change", "keeps its") while at least one other check
  remains: in a live run the reviewer refused a correct speed change over
  them. Limit: any check with those words goes, even one the friend asked for.
  The prompt also says to check the plainest case of the ask (one jump
  from the floor, the hero on flat ground) and never name a place, move or
  mechanic the friend did not mention (T-98: T-96 platformer check run 2,
  where "a wall-jump carries the hero higher up a chimney" got a correct
  "make jumps much higher" refused three times). Prompt only, measured by
  the T-98 re-runs.
- Route `POST /parties/:id/callouts` (`server/app/src/callouts.ts`),
  screenshots members only with quotas (`server/app/src/shots.ts`).
- Web: "Play here" overlay, call-out sheet, Call-outs panel.
- Decision: [0021](../decisions/0021-callouts.md).

## How to test it

- `make callout-test` (router plus a real-Godot scripted call-out); kit GUT
  pick tests; `server/app/tests/callouts*.test.ts`; Playwright
  `callout.spec.ts` in `make web-test`.
- End to end in `make world-e2e` (Cy calls out a critter in a real world).
  The picker's pick tolerance (a point up to 56 viewport px past the edge
  counts as on screen) is for picking, not aiming: a test must click inside
  the window (T-15f, [live-world.md](live-world.md)).

## Limits

- JPEG or PNG screenshots only; 50 MB of screenshots per party.

## Borrowed from

Our own design (pointing at objects is the gap competitors leave open).
