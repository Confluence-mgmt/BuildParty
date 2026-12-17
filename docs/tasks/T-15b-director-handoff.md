# T-15b: Director hand-off fixes

- Wave: M2 follow-up · Depends on: T-15, T-16 · Milestone: M2
- Allowed folders: `server/agents/director/`, `server/agents/producer/`
  (hand-off seam only), `agents/director/`, and their tests
  (`server/app/tests/handoff.test.ts` is the hand-off seam's test).
- Allowed protected paths: none.

## Goal

What the Director decides in ideate reaches realize whole and honest. This
comes from the PR 27 spot-check (proposal in `docs/PROGRESS.md`, T-16 notes).

## Acceptance checks (each one is a mocked-model test that failed before the fix)

1. The Director's pitch never promises a mechanic it parked in Later: the
   built-in wording, the Board's winning card and GameSoul.md leave out a
   fourth add-on; Opus's fold-in gets only the kept add-ons, and a model line
   that still names a parked add-on falls back to the built-in wording
   (`server/agents/director/tests/scenarios.test.ts`, "one leader", T-15b).
2. `server/app/tests/handoff.test.ts` covers everyone, inspire and leader
   modes, and checks every IdeateResult field (pitch, genre, core loop,
   mechanics, tone, scope, Later) against the Director's GameSoul.md after
   realize starts.
3. Design gap closed: realize keeps the Director's win condition, and its
   "Not this" line when realize settles the same solo or online play mode;
   the build plan's win-screen task uses the kept win condition
   (`server/agents/producer/tests/scenarios.test.ts`, T-15b).
4. The M2 three-browser end-to-end test (`party-e2e`) still passes.

## Out of scope

- The playtest-notes hand-off to the next sprint and the lane hand-back to
  the Producer: already covered by T-16 (`make feedback-test`) and T-14
  (`lane-orphaned` scenario); the T-15b proposal lists no bug there.
- Opus's brief polish (`server/flow`, T-06) could still write a parked
  add-on into the pitch; the flow is outside this task's folders.
