# Gates

## What it does

Every change passes four gates before a friend sees it: build check, headless
playtest, a code-blind reviewer, then merge. A failure goes to the debugger
loop, which records the error signature and fix.

## How it works

- `server/gates/src/`: `pipeline.ts` (gate order), `playtest.ts` plus
  `godot/playtest.gd` (10 game seconds, movement probe, seeded random input,
  menu presses, screenshots and a frame sheet), `demo.ts` (input demos: a
  mechanic task must ship `.buildparty/demos/<taskId>.json` with timed inputs
  and state checks, replayed at a fixed 30 fps; when the game reloads its
  level the demo finds the new player through playtest.gd's `_find_player`), `reviewer.ts` (Opus,
  code-blind: task, acceptance, GameSoul, style bible, images, findings;
  the look is judged only on what the task adds or changes, so a genre
  kit's untouched art is not a reason to fail a task that is not about the
  look),
  `debuglog.ts` ([debug-log](../debug-log.md)).
- Agent folders `server/gates/agents/{reviewer,playtester,debugger}/`
  (AGENT.md, skills, checklists, examples).
- Decisions: [0003](../decisions/0003-debug-protocol.md),
  [0007](../decisions/0007-gates.md), [0008c](../decisions/0008c-input-demos.md).

## How to test it

- `make gates-test` (mocked reviewer, request snapshot); input demos on real
  Godot in `server/gates/tests/godot/demos.test.ts`. Live: `make gates-live` (paid).

## Limits

- The reviewer sees pictures and measured findings, never code, so it cannot
  judge code quality or docs.
- Live runs showed tasks failing the reviewer even after build and playtest
  passed (T-08b batch 6; batch 7: 0 of 15, mostly criteria about logs and
  tests and untouched kit art, fixed in the T-08b criteria PR).

## Borrowed from

OpenGame Debug Skill protocol (Apache-2.0, `vendor/opengame`), Genex check
tool (MIT).
