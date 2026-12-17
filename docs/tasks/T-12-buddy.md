# T-12: buddy agent (one per friend)

- Wave: M2 wave 2 (with T-10, T-11, T-17) · Depends on: T-09 · Milestone: M2
- Allowed protected paths: (none)

## Goal

Each friend has a buddy who interviews them, turns their idea into a pitch
card, relays others' ideas back in plain words, and explains what is
happening.

## Files

- `agents/buddy/AGENT.md` (personality, rules, inputs and outputs)
- `server/agents/buddy/` (runtime, tests, README)
- `Makefile` targets `buddy-test` (in `make test`) and `buddy-live`
- `docs/decisions/0012-buddy-agent.md`

## Do

1. `agents/buddy/AGENT.md`: warm, brief, no jargon; the "May I...?"
   collaborative protocol from the vendored brainstorm-game skill before
   posting anything on the friend's behalf; inputs and outputs.
2. TypeScript runtime on the Anthropic SDK: `claude-haiku-5-5` for small talk
   and routing, `claude-sonnet-5-5` for interviews and pitch writing. One buddy
   per member with a short memory (summary plus last N turns) behind a storage
   interface, stubbed in memory until wired.
3. Behaviors: greet with a name and one warm-up question; interview with the
   T-06 ideate steps (imported from `server/flow`, not copied); draft a pitch
   card and ask "May I post this?", emitting `addCard` only on yes; relay
   other members' cards in one line and turn the reaction into a vote or an
   objection card; leader mode collects non-leaders' add-ons and objections as
   cards addressed to the leader; explain phase changes and gate failures in
   plain words.
4. Implement T-10's `BuddyGateway` (defined locally while T-10 is open).
5. Guardrails: never post without a yes; refuse named-IP copies (T-06 guard);
   per-member spend cap.
6. Tests: scripted conversations with mocked models (normal, frozen, says no,
   IP request, leader-mode add-on); live suite `make buddy-live` under $1.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green. Each scripted path emits the right Board actions and never
  posts without consent (`server/agents/buddy/tests/conversations.test.ts`).
- `make buddy-live` exists and skips without the key; registering it as a
  `harness-live.yml` suite needs `.github/`, which T-12 does not have: T-15
  adds it.
- PROGRESS.md updated; T-12 done.

## Out of scope

Voice, Director logic (T-13), wiring into the room (T-15).
