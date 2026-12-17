# Realize

## What it does

After ideation the group realizes the game together: quick votes on the
realize questions (genre kit, controls, scope), an Art Director's 3 style
options with style frames, and a Producer plan that splits the work into 3 to
6 lanes with owners. The group approves the plan by its mode (majority, leader
or host) or sends it back. Approved tasks go to the harness.

## How it works

- `server/agents/producer/src/`: `realize.ts` (`RealizeSession`, votes with a
  default preselected, host or leader lock, timeout takes the default),
  `art-director.ts` (writes `style-bible.md`), `producer.ts` (lanes,
  `plan.json`), `handoff.ts` (keeps the Director's win condition and "Not this"
  lines), `scope.ts` (scope creep goes to `.buildparty/scope.json`),
  `adapter.ts` (`HarnessAdapter`: one harness run per lane task).
- Prompts `agents/producer/AGENT.md`, `agents/art-director/AGENT.md`.
- Style frames come from the asset router (see [assets](assets.md)).
- Solo version: the question flow `server/flow/` and `app/flow/` (T-06).
- Decisions: [0006](../decisions/0006-question-flow.md),
  [0014](../decisions/0014-realize-together.md).

## How to test it

- `make producer-test` (5 scenarios plus a real `harness run --fake` on
  games/smoke), `make flow-test`. Live: `make producer-live`, `make flow-live`.

## Limits

- Style frames are placeholders until an image key exists (none for now).

## Borrowed from

Realize questions and plan format from T-06, built on Summer's skills (MIT).
