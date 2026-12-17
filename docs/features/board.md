# Board

## What it does

The shared Board holds the party's cards (pitches, ideas, worries, add-ons,
Director cards), votes, lanes with owners, the plan, tasks by lane with gate
badges and live status lines.

## How it works

- Pure Board logic in `packages/board/src/index.ts`: actions for cards,
  votes, tie-breaks per group mode, lanes, plan, tasks, path claims, status.
  The party room applies these actions; the client's mock server uses the
  same package (`app/web/mock/`).
- Call-outs add tasks with `addTask` (unknown owner lands in a
  Director-owned "Call-outs" lane). The merge queue writes per-task status
  lines (position, gate in progress, ETA).
- Decision: [0009](../decisions/0009-m2-app-server.md).

## How to test it

- `make packages-test`: Board unit tests at 100% line coverage.
- `make web-test`: the Board in the web client.

## Limits

- Votes are one per member per card; no weighted votes.
- Lane disagreements are not yet decided by owners or a vote: see
  [architecture](../architecture.md#lane-disagreements) (T-51).

## Borrowed from

Card and vote layout follows Summer Board and FigJam-style voting; the code is
ours.
