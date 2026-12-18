# server/gates: the quality gates (T-07)

No change reaches a friend's game unless it builds, plays, and matches the
brief and the look. Every harness attempt goes through four gates in order;
the first failure rejects the change, names the gate and says why in plain
words, and the later gates are skipped. Design:
`docs/decisions/0007-gates.md`.

| Gate | What runs | Rejects when |
|---|---|---|
| build | `GodotChecks` from the harness: `scripts/ci/check.sh` (import, GUT, Web export, screenshot) plus Genex's whole-project load; `--quick` runs import plus the load only | the import or a script breaks |
| playtest | first the task's input demo (T-08c, below) when there is one; then `godot/playtest.gd` in the game, sandboxed: 10 s of game time at a fixed 30 fps, a movement probe, then seeded random input; 3 screenshots and a frame contact sheet | a mechanic task has no demo, a demo expectation fails, it does not start, crashes or hangs, logs any error, the main loop stalls, or the player does not respond to input |
| reviewer | one Claude call, code-blind: task, acceptance list, GameSoul, style bible, the demo's frames and expectation results, the playtest images and findings | the look or the result does not match the brief or the style bible |
| merge | the harness merges the worker copy | (only after the three above pass) |

On a rejection the next worker attempt gets the reason, the details and
every matching entry of `docs/debug-log.md`, plus the debugger protocol
(`agents/debugger/`). When a later attempt passes, the fix is recorded in
the debug log (with `--record-fixes`).

## Input demos (T-08c)

With a task id (`GateInput.taskId`; the harness and the studio pass the plan
task's id, the CLI takes `--task-id`), the playtest gate replays the worker's
`.buildparty/demos/<taskId>.json` with `games/_shared/demo/demo.gd`
(`GodotPlaytester.demo`, `src/demo.ts`): fixed frames, seeded RNG, marked
screenshots and a contact sheet, every expectation checked. A failed
expectation fails the gate; a mechanic task (`GateInput.mechanic`, else a
word check) without a demo fails with "Add an input demo". Random play still
runs after a passing demo as the crash and soak check. Format and limits:
`games/_shared/demo/README.md`; design: `docs/decisions/0008c-input-demos.md`.

```sh
cd server/harness && npm ci && cd ../gates && npm ci
# Gate a game folder as it is (rule-based palette reviewer, no API key):
bin/gates.mjs check --game ../../games/smoke --task "smoke test" --quick --fake
# The harness with the gates (real Claude; costs money, capped):
ANTHROPIC_API_KEY=... bin/gates.mjs run --game ../../games/smoke --task "make the sprite red"
```

## Tests

- `npm test`: gate order, rejection rules, the code-blind reviewer request,
  the debug log and the playtest verdicts, all with fakes.
- `npm run test:godot`: real Godot. Fixtures in `tests/fixtures.ts`: a good
  change, a script error (build), a player that can't move, a crash after
  5 s and runtime error spam (playtest), neon pink against a muted style
  bible (reviewer, mocked by the pixel-based `PaletteReviewer`).
- `tests/demo.test.ts` (mocked): the demo schema, the mechanic word check,
  missing, invalid, failing and passing demos through the pipeline, and a
  snapshot of the reviewer's request with demo evidence
  (`tests/snapshots/`, rewrite with `UPDATE_SNAPSHOTS=1 npm test`).
- `tests/godot/demos.test.ts` (real Godot, in `test:godot`): double jump,
  coin score and critter stomp on the platformer kit, each demo passing on
  the good build and failing on a broken one; 5 identical demo runs.
- `npm run test:live` (`make gates-live`, also run by `make harness-live`):
  the real reviewer rejects neon pink and passes the good change. Skips
  without `ANTHROPIC_API_KEY`.

## Code-first verdict (T-54c)

`src/verdict.ts` (`decide`), `src/rubric.ts`, `src/color.ts` (CIEDE2000) and
`src/rejudge.ts` (stored evidence bundles), prompt `agents/judge/AGENT.md`:
code decides hard facts first, the reviewer judges each criterion against
evidence ids. Not wired into the pipeline yet. See `docs/features/gates.md`.

## Layout

- `src/pipeline.ts` gate order · `src/playtest.ts` + `godot/playtest.gd`
  playtester · `src/reviewer.ts` reviewer and agent folders ·
  `src/debuglog.ts` debug log · `src/png.ts` pixel facts · `src/fake.ts`
  fakes · `src/cli.ts` `gates run|check`
- `agents/<role>/` reviewer, playtester, debugger: `AGENT.md`, `skills/`,
  `checklists/`, `examples/` (spec layout)
