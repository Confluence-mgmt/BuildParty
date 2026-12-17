# 0008c: Input demos prove mechanics to the gates

Status: accepted (T-08c). Revisit after the first live studio runs with demos
(live validation, needs Mike's OK for spend).

## Context

T-08b's live runs reached the reviewer, which then rejected tasks because ten
seconds of seeded random input never showed the new mechanic. Random input is
the wrong evidence for "the double jump works".

## Decision

- The worker writes `games/<slug>/.buildparty/demos/<taskId>.json` for every
  task that adds or changes a mechanic: timed input events, optional setup
  (player spawn, a scene to load), up to 6 marked screenshots and 1 to 20
  state expectations (`player`, `node` path or `group` count; a point check
  or a min/max window; optionally relative to time 0). 30 s at most. Schema:
  `DemoSchema` in `server/gates/src/demo.ts`, exported to
  `games/_shared/demo/demo.schema.json`.
- The replayer is `games/_shared/demo/demo.gd`, run by the existing
  playtester script with `--demo`. Not a project autoload: the gates copy it
  next to `playtest.gd` for the run, so every game gets it with no
  `project.godot` edit and no copy to keep in sync.
- Determinism: fixed 30 fps, inputs applied on the first frame at or after
  their time, the seeded RNG restarted when the game is in play (after any
  menu). Tested: 5 identical runs.
- Gate order: build, then the demo (any failed expectation fails the
  playtest gate), then the T-07 random playtest as a crash and soak check,
  then the reviewer, which gets the demo frames first, its contact sheet, and
  every expectation with its measured value.
- "Mechanic task" = the plan says so (`GateInput.mechanic`), else a word
  check on the task text (jump, enemy, pickup, score...), leaning towards
  yes. No task id (manual harness runs, the fake studio) means no demo rule:
  T-07 behaviour.
- Expectation labels are worker text: validated by the schema, stripped to
  plain characters, framed as data for the reviewer. The reviewer is told to
  check that the expectations really prove the acceptance criteria.

## Consequences

- A mechanic task costs the worker one small JSON file; a missing or invalid
  one fails fast with the format in the feedback.
- The worker can write weak expectations; the reviewer is the backstop.
- Same in-process trust limit as T-07 (decision 0007).
