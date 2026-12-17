# Playtest feedback loop (T-16)

The "Play together" step: freeze, play, ask, plan the next sprint, roll back.
Decision: `docs/decisions/0016-playtest-feedback.md`.

- `playtest.ts`: `Playtest`, one per built game in a party. `start` (host or
  leader) freezes version n and publishes its link; `tick` every second ends
  the play time and the answer wait; `hear` reads chat answers (fun, one
  change, OK to share); `submit` takes the client's form; `rollback` (host).
- `versions.ts`: the game folder as a git repo; `freeze` (commit plus tag
  `bp-v<n>`), `rollback` (one revert commit, restore fallback).
- `sprint.ts`: `proposeSprint` (Opus, checked) or `builtinProposal` (keyword
  clustering); `sprintPlan` turns it into the next plan revision.
- `store.ts`: versions and notes per game, as JSON outside the game repo.
- `preview.ts`: `LocalPreview` copies the play page to `/play/<slug>--v<n>/`.

`server/app/src/agents.ts` wires it into `PartyAgents`. Tests:
`make feedback-test`.
