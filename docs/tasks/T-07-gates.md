# T-07: Reviewer and playtester gates in the product

- Wave: 4 · Depends on: T-02, T-05 · Milestone: M1
- Allowed protected paths: (none)

## Goal

Every change the harness makes to a game passes build check, headless
playtest and Reviewer judge before it is kept. Broken changes never reach
the playable build.

## Files

- `server/gates/`: gate pipeline (build check, headless playtest run with
  screenshots, Reviewer judge against GameSoul, then accept or reject).
- `server/gates/tests/`: tests with seeded broken and good changes.
- Product agent folders for the Reviewer and Playtester roles (spec: every
  agent is a folder with AGENT.md, skills/, checklists/, examples/).

## Acceptance checks

- A change that breaks the Godot import is rejected with a plain-words
  reason.
- A change that runs but crashes within 10 seconds of play is rejected.
- A change that runs fine is accepted and its screenshot is stored.
- The Reviewer judge is code-blind: it sees only screenshots, GameSoul and
  the task (test checks the prompt inputs).

## Out of scope

Merge queue for many lanes, live world hot reload (M3), style bible (M2).
