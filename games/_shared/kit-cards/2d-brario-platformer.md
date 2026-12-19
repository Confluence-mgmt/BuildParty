# Template card: 2d-brario-platformer (Summer, single player)

Cheat sheet for the lead and workers (T-54b). The template's own brief is in
its `template.json` (`agentBrief`).

## Scene tree

- Main scene `res://scenes/MainMenu.tscn`; Start calls
  `GameManager.reset_game()` and switches to `res://scenes/Level.tscn`
  (the playtester presses the menu for you; demo time 0 is in the level).
- `Level` (Node2D, `scripts/level_loader.gd`)
  - `Camera2D` with `Background`
  - `Entities`: one instance per level character, with Godot's default names
    (`Player`, `Critter`, `Critter2`, `Coin`, `Coin2`, ...)
  - `HUD` (`scenes/HUD.tscn`, `scripts/hud.gd`: hearts and coin counter)

## Player

- `scenes/Player.tscn`, `scripts/player.gd` (CharacterBody2D), group
  `player`. `SPEED 200`, `JUMP_VELOCITY -560`, `GRAVITY 1100` (one jump rises
  about 142 px), `COYOTE_TIME 0.10`, `IFRAME_TIME 1.2`.
- Lives and coins are on the `GameManager` autoload (`lives`, `coins`,
  signals `lives_changed`, `coins_changed`): in a demo, check subject `node`,
  path `/root/GameManager`, property `coins` or `lives`.

## Input actions

`move_left` (A, Left), `move_right` (D, Right), `jump` (Space, W, Up).

## Grid and levels

- `TILE = 32` px; cell (x, y) centre is `(x*32+16, y*32+16)`. Levels are ASCII
  files `levels/level_01.txt`..`level_04.txt` listed in `level_files` in
  `scripts/game_manager.gd`. Legend: `#` block, `P` spawn, `G` critter, `D`
  door, `-` / `|` moving platforms, `/` `\` slopes, `o` bounce pad, `x`
  crumbling block, `^` spike, `s` saw, `c` coin, `h` heart, `B` boss.
- Level 1: spawn `P` at cell (3, 8) = (112, 272).

## Where to add things

- New tile or enemy: a scene in `scenes/`, a script in `scripts/`, one match
  case in `scripts/level_loader.gd`, a letter in a level file.
- New level: a `levels/level_05.txt` plus its path in `level_files`.
- UI: `scenes/HUD.tscn` and `scripts/hud.gd`; end screens `GameOver`,
  `WinScreen`.

## Traps

- Extend `GameManager` and `Sfx` (autoloads) instead of adding singletons.
- Losing the last life switches to the game-over scene: a demo that takes
  hits should not run out of lives before its checks.
- Don't rewrite the level loader or `GameManager` spine.
