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
