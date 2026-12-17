# Playtest

## What it does

The host freezes the game as version n and everyone plays it. Each buddy asks
"Fun 1 to 5?", "One thing to change?" and "OK to share it with the group?".
The Director turns the notes into 3 to 6 next-sprint tasks, which go through
plan approval into the harness. Version history shows play links and average
fun; the host can roll back.

## How it works

- `server/agents/feedback/src/`: `playtest.ts` (freeze: a git commit and tag
  `bp-v<n>`, build served at `/play/<slug>--v<n>/`), `store.ts` (notes in
  `data/playtests/<slug>.json`), `sprint.ts` (clustering, Opus with a keyword
  fallback; `RealizeSession.nextSprint`), `versions.ts` (history, host-only
  rollback as one new revert commit).
- Decision: [0016](../decisions/0016-playtest-feedback.md).

## How to test it

- `make feedback-test`; the three-browser `make party-e2e` runs a playtest, a
  next sprint and a rollback.

## Limits

- Play time is host-set (default 5 min); no async playtests between sessions.

## Borrowed from

Our own design; git tags give the version history for free.
