# T-14: realize together (questions, style vote, lanes, plan approval)

- Wave: M2 wave 3 (with T-13) · Depends on: T-10, T-12 · Milestone: M2
- Allowed protected paths: (none)

## Goal

After the idea is picked, the group answers the realize questions together,
votes a style, splits the game into lanes each friend owns, and approves one
plan the harness can build.

## Files

- `agents/producer/AGENT.md`, `agents/art-director/AGENT.md`
- `server/agents/producer/` (runtime, tests, README): group questions, Art
  Director, Producer, approval, harness adapter, the realize session
- `Makefile` targets `producer-test` (in `make test`) and `producer-live`
- `docs/decisions/0014-realize-together.md`

## Do

1. Group question flow: reuse the T-06 realize steps (kit, camera and
   controls, art style, audio mood, players, target) through `FlowSession`.
   Each question goes to everyone as a quick vote with the recommended
   default preselected. The host or leader can lock an answer, and a timeout
   takes the default.
2. Art Director (`claude-sonnet-5-5`, vendored art-direction skill): 3 text
   style options, and on a vote, writes `style-bible.md`. Image style frames
   are an extension point: an interface plus a stub (real images in M3).
3. Producer (`claude-opus-5-5`): split GameSoul into 3 to 6 lanes. Propose
   owners from members' stated interests and let friends claim or release
   lanes (packages/board `claimLane`). Unclaimed lanes go to "director".
4. Plan: tasks per lane with acceptance checks, in T-06's plan.json schema
   plus a `laneId`, posted as Board tasks. Nothing builds until `approvePlan`
   (host, leader, or majority depending on mode).
5. After approval, hand plan.json to `server/harness` through a thin adapter,
   one harness run per lane task in order, pushing StatusLine updates and
   task status to the Board.
6. Tests: mocked scenarios (everyone accepts defaults; a split vote on style;
   two friends claim the same lane; a friend leaves while owning a lane; plan
   rejected and then revised). The adapter test runs one real harness dry run
   on `games/smoke`.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green. Each scenario in
  `server/agents/producer/tests/scenarios.test.ts` ends with
  `style-bible.md`, lanes with owners, an approved `plan.json`, and harness
  runs queued with status lines.
- `server/agents/producer/tests/adapter.test.ts` runs `harness run --fake`
  on a copy of `games/smoke` for one lane task and moves the Board task to
  done with status lines.
- PROGRESS.md updated; T-14 done.

## Out of scope

UI (T-15), wiring into the PartyRoom (T-15), call-outs and the live world
(M3), real style frame images (M3), Director merging and group modes (T-13).
