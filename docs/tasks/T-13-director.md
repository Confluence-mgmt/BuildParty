# T-13: Director agent and group modes (ideate together)

- Wave: M2 wave 3 (with T-14) · Depends on: T-10, T-12 · Milestone: M2
- Allowed protected paths: (none)

## Goal

The Director turns several friends' pitches into one game everyone wants, in
every group mode, and writes the group's GameSoul.md.

## Files

- `agents/director/AGENT.md` (role, rules, inputs and outputs)
- `server/agents/director/` (runtime, tests, README)
- `Makefile` targets `director-test` (in `make test`) and `director-live`
- `docs/decisions/0013-director.md`

## Do

1. `agents/director/AGENT.md`, based on the vendored brainstorming and
   brainstorm-game skills. Model: `claude-opus-5-5`.
2. Ideate phase logic driven by Board events:
   - Everyone pitches: wait until every connected member has a pitch, or a
     timeout (host can skip); cluster the pitches; name overlaps and
     conflicts in one line each; post 2 or 3 merged cards with parentIds;
     open a vote, tally with packages/board rules, runoff on a tie.
   - One leader: the leader's pitch is the base; other members' idea and
     objection cards are suggestions the leader accepts or rejects; the
     leader breaks ties.
   - Inspire us: 4 vibe chips as cards, votes, then 3 pitch cards, then a vote.
3. On a winner: write `games/<slug>/.buildparty/GameSoul.md` in the T-06
   schema with T-06's writer (not a fork), then move the party to realize.
4. A mode switch mid-phase keeps existing cards and votes.
5. Guardrails: at most 3 mechanics; T-06's IP guard; scope check against the
   kit list.
6. Tests: mocked-model scenarios per mode with 3 members (clear winner, tie
   then runoff, leader override, member leaving mid-vote, mode switch); live
   suite `make director-live` (under $2).

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green. Every scenario in
  `server/agents/director/tests/scenarios.test.ts` ends with a schema-valid
  GameSoul.md and the party in the realize phase.
- `make director-live` exists and skips without the key. Registering it as a
  `harness-live.yml` suite needs `.github/`, which T-13 does not have.
- PROGRESS.md updated; T-13 done.

## Out of scope

Lanes and plan (T-14), UI changes and wiring into the room (T-15).
