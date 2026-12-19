# Demo: input demos that prove a mechanic (T-08c)

Ten seconds of random input almost never shows a new mechanic (a double
jump, an enemy type, a pickup), so the reviewer kept rejecting good work. An
input demo is the worker's proof instead: a short script of timed inputs plus
state checks, replayed by the playtester on fixed frames.

- `demo.gd`: the replayer. The gates copy it next to the playtester
  (`server/gates/godot/playtest.gd`) into the game's
  `addons/buildparty_ci/` for the run only, so no game needs an autoload
  entry and nothing ships. `playtest.gd -- --demo=<file>` enables it.
- `demo.schema.json`: the JSON schema, generated from `DemoSchema` in
  `server/gates/src/demo.ts` (a test keeps them equal; rewrite with
  `UPDATE_SNAPSHOTS=1 npm test` in `server/gates`).

## Where and when

`games/<slug>/.buildparty/demos/<taskId>.json`, written by the worker for
every task that adds or changes a mechanic. The gate needs the task id
(`GateInput.taskId`, passed by the harness and the studio): with no demo on a
mechanic task the playtest gate fails with "Add an input demo". Look-only
tasks need none.

## Format

```json
{
  "version": 1,
  "duration_ms": 2500,
  "seed": 1,
  "setup": {"spawn": [600, 150]},
  "inputs": [{"t_ms": 500, "action": "jump", "pressed": true},
             {"t_ms": 600, "action": "jump", "pressed": false}],
  "shots": [{"t_ms": 900, "label": "top of the jump"}],
  "expect": [{"label": "the player leaves the ground",
              "subject": "player", "property": "global_position:y",
              "from_ms": 500, "to_ms": 1500, "reduce": "min",
              "relative": true, "op": "lt", "value": -100}]
}
```

- Time 0 is the first frame the game is in play (after any start menu the
  playtester pressed through). At most 30 s.
- `inputs`: input-map actions; a press also sends the action's bound keys.
  Or `key` instead of `action` (T-95): a key by its Godot name (`Shift`,
  `Space`, `Z`, `Right`), sent as a key event, so a check need not know the
  change's action names.
- `setup.spawn` places the player at time 0; `setup.scene` loads a `res://`
  scene instead of the main scene.
- `expect`: `subject` `player`, `node` (+ `path` from the scene root or
  `/root/...`) or `group` (+ `group`: the node count). `property` is a
  property path (`coins`, `dead`, `global_position:y`, `text`). A point check
  at `t_ms`, or the `min`/`max` over `from_ms`..`to_ms`; `relative` compares
  the change since time 0; `op` lt, le, gt, ge, eq, ne.
- T-95 subjects for plan contracts: `text` (+ `pattern`: the first shown
  label matching it, capture group 1 as the value), `children` (+ `path`:
  shown children), `first` (+ `group`, `script` or `class` with `under`,
  optional `deep`). `setup.set` presets up to 4 autoload properties before
  the scene starts; one the game cannot take fails the run (`demo-setup`).

## The run

Fixed 30 fps (`--fixed-fps`), the seeded RNG restarted at time 0, each input
on the first frame at or after its time. It saves `demo-shot-<n>.png` at the
marked times and `demo-sequence.png` (8 frames across the demo), writes
`demo-result.json`, and prints `demo_*` events that `server/gates/src/playtest.ts`
(`evaluateDemo`) turns into the gate's verdict. Any failed expectation fails
the playtest gate. The same demo on the same build gives the same result
(tested 5 runs in a row in `server/gates/tests/godot/demos.test.ts`).

Same limit as the T-07 playtester: the game runs in the same process and a
determined game could fake the events. Duplicate `demo_start`/`demo_end`
lines and an early quit are caught; out-of-process proof is a follow-up.
