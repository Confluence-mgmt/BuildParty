# T-08b: Live studio runs and the M1 sign-off

- Wave: 5 · Depends on: T-08 · Milestone: M1
- Allowed protected paths: none

## Goal

Prove T-08 on GitHub: the studio workflow turns one sentence into a hosted,
playable game, three times, and the nightly job runs.

## Files

- `docs/PROGRESS.md`: per run the idea, kit, result, wall time, cost and play
  link; M1 marked done (or what is left).
- `build-process/` screenshots in the project files (not in the repo).
- Fixes found by the runs, each small and inside T-08's files.

## Acceptance checks

- The studio workflow, started with one sentence (Actions, studio, Run
  workflow), ends with a working play link (its browser check is green).
- Three live runs from different genres, including "a cozy game where you
  grow glowing mushrooms": at least 2 of 3 finish under 60 minutes with all
  gates green; a failed one has a clear report. Time and cost per run in
  `docs/PROGRESS.md`, with the play links.
- The nightly job runs and reports (one run by hand).
- M1 is marked done in `docs/PROGRESS.md`.

## Spend

Each live run is capped by the workflow's `budget` input (default $8, plus
under $1 for the question flow). Mike asked to keep spend low and to be told
before monthly spend could pass $50: three runs are at most about $27.

## Out of scope

New pipeline features; M2.

## Needs Mike

Play the three links on his phone and say what's off. That is the M1
sign-off.
