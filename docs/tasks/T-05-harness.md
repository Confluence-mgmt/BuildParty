# T-05: Agent harness (lead plus workers, sandbox, judge)

- Wave: 3 · Depends on: T-02, T-03 · Milestone: M0
- Allowed protected paths: vendor/

## Goal

Port the Genex Loop pattern so the product can run a lead agent that hands
tasks to Claude workers, each in its own copy of a game repo, and a judge
that scores the result.

## Files

- `vendor/genex/`: add the Loop sources (MIT), pinned commit.
- `server/harness/`: TypeScript wrapper around the Loop: task in, worker
  copy, Claude Agent SDK or Claude Code worker, health check, judge, result.
- `server/harness/tests/`: unit tests with a fake model, plus one live test
  behind an env flag.
- `docs/decisions/0004-harness.md`: what we kept from Genex, what we changed.

## Acceptance checks

- Given a task "change the player speed to 2x" and a Summer template, the
  harness makes a worker copy, runs a worker, and returns a diff (fake model
  in CI, live model behind `BP_LIVE=1`).
- Workers cannot write outside their copy (sandbox test).
- A health check rejects a change that breaks the headless Godot import.
- The judge returns a score and reasons from a screenshot plus GameSoul.
- Per-worker turn and spend caps are enforced and tested.

## Out of scope

Party service, buddies, the question flow, hot reload into a live world.
