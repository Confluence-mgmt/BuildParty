# Template card: 2d-grid-puzzle (Summer GridKit, single player)

Cheat sheet for the lead and workers (T-54b). The template's own brief is in
its `template.json` (`agentBrief`).

## Scene tree

- Main scene `res://screens/main_menu.tscn`; `GameFlow.goto("game")` opens
  `res://game.tscn` (the playtester presses the menu for you).
- `Game` (Node3D, `scripts/game_manager.gd`)
  - `TickManager` (`scripts/tick_manager.gd`, `interval` 0.14 s per step)
  - `Level` (Node3D, `scripts/level.gd`): every entity is a child with an
    engine name (`@CharacterBody3D@12`); `Level.player` holds the player.
  - `Camera3D`, `WorldEnvironment`, `UI` (`Status` label)

## Player

- `scripts/player.gd` extends `GridEntity` (CharacterBody3D). Not in a group;
  the playtester finds it by its script name. In a demo use subject `player`.
- Turn-based mode (the default, `LevelManager.move_mode = 0`): one step per
  tick while a move action is held. Real-time mode (`1`): `MOVE_SPEED 5`
  with `move_and_slide`.

## Input actions

`move_up`, `move_down`, `move_left`, `move_right` (WASD, arrows), `action`,
`camera_toggle` (Tab), `restart` (R).

## Grid

- `Grid` (`scripts/grid.gd`): cell size 1.0; cell (x, y) is world
  `(x, 0, y)`: map x is world x, map y is world **z**. Check positions with
  `global_position:x` and `global_position:z`.
- Levels: the `LEVELS` array in `scripts/autoload/level_manager.gd`
  (`{name, realtime, map}`); level 1 "Warmup" has the player at cell (2, 2)
  and a star at (4, 2). Legend: `#` wall, `@` player, `$` crate, `*` star,
  `E` enemy, `K`/`D`/`.` key, door, plate; `b`/`B`/`1`, `g`/`G`/`2`,
  `r`/`R`/`3` coloured plates, keys and doors.

## Where to add things

- New legend entry: one `LEGEND` row plus one match case in `build()` in
  `scripts/level.gd`. Visuals are built in code in `scripts/visuals.gd`.
- Win rule: `is_won()` in `scripts/level.gd` (all stars, else crates on plates).
- UI: `UI/Status` in `game.tscn`, screens in `screens/`.

## Traps

- Hold a move for at least one tick (about 200 ms) per step in turn-based mode.
- Collecting the last star wins and leaves the level (the scene changes): put
  checks before that.
- Textured blocks are 6 QuadMesh faces, never BoxMesh (its UVs crop textures).
- Don't rewrite the Level, GridEntity or TickManager spine or `scripts/grid.gd`.
