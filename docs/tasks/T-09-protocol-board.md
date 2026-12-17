# T-09: shared protocol and Board core library

- Wave: M2 wave 1 · Depends on: T-08 (touches only packages/, so it can run beside it) · Milestone: M2
- Allowed protected paths: (none)

## Goal

Every later M2 task (T-10 party server, T-11 web client, T-12 buddy, T-13
Director) builds against one typed contract and one tested Board logic
library, so parallel workers don't drift.

## Files

- `packages/protocol/` (zod schemas, types, `docs/protocol.md` generator)
- `packages/board/` (pure Board functions)
- root `package.json` npm workspace, `Makefile` target `packages-test`
- `docs/decisions/0009-m2-app-server.md`, `docs/protocol.md`
- `tests/test_packages.py`

## Do

1. Copy the M2 app server decision to `docs/decisions/0009-m2-app-server.md`.
2. `packages/protocol`: Party, Member, Card, Lane, Task, Claim, StatusLine,
   Callout; client messages (join, chat-to-buddy, vote, claim-lane,
   approve-plan, set-mode, start-phase, playtest) and server messages (state
   patch, buddy-say, notice); a version field; `docs/protocol.md` generated
   from the schemas.
3. `packages/board`: pure functions over BoardState: addCard, vote,
   mergeCards, tally (tie-break per mode), setMode, claimLane, releaseLane,
   proposeTasks, approvePlan, setTaskStatus, claimPath (conflict when another
   lane holds the path), pushStatus. Each validates input with protocol
   schemas and returns `{state, events}` or an error.

## Acceptance checks (each becomes a test or CI step, written first)

- Unit tests for every action and edge case: tie in "everyone" mode is a
  runoff; tie in "leader" mode goes to the leader; a friend leaving while
  owning lanes gives them to "director"; double claim conflict; vote changes.
- Coverage of 90% or more on `packages/board` (c8 gate in `npm test`).
- The packages build and are importable from `server/` and `app/`
  (`tests/test_packages.py`).
- `docs/protocol.md` exists and matches the schemas (protocol test).
- `ci` green; PROGRESS.md updated.

## Out of scope

Networking, UI, models.
