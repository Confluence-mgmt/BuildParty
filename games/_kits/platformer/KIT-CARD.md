# Kit card: platformer (shared world, `mp-platformer`)

Cheat sheet for the lead and workers (T-54b). Long form: `KIT.md`.

## Scene tree (main scene `res://kit/world.tscn`)

- `World` (Node2D, `kit/world.gd`): builds the level, spawns heroes, starts Net.
  - `Camera` (`scripts/camera.gd`) with `Background`
  - `Level` (`kit/level.gd`): one child per level cell, named `<kind>_<x>_<y>`
    (`coin_5_7`, `critter_25_8`, `door_36_8`), each with a `bp_id` meta.
  - `Players`: one hero per peer, named by peer id. Offline (no flags, as in
    the playtester and demos) the only hero is `/root/World/Players/1`.
  - `WorldState` (`kit/world_state.gd`), `HUD` (`scenes/HUD.tscn` + `kit/hud.gd`)

## Player

- Scene `kit/scenes/Player.tscn` (inherits `scenes/Player.tscn`), script
  `kit/player.gd` extends the template's `scripts/player.gd`. Group `player`.
- Tuning constants live in `scripts/player.gd`: `SPEED 200`, `JUMP_VELOCITY
  -560`, `GRAVITY 1100` (one jump rises about 142 px), `COYOTE_TIME 0.10`.
- Per-hero stats are properties on the hero (`hearts`, `coins`, `goals`), not
  on `GameManager`: demo checks read `player` `coins`, `hearts`.
- The server runs the physics from `set_input(x, jump)`; offline the hero reads
  the input map itself.

## Input actions

`move_left` (A, Left), `move_right` (D, Right), `jump` (Space, W, Up).

## Grid and spawn

- `TILE = 32` px; cell (x, y) centre is `(x*32+16, y*32+16)`.
- `levels/level_01.txt` (the kit's level): spawn `P` at cell (3, 8), so the
  first hero stands at (112, 272); later heroes 40 px to the right each.
  Coins at row 7 cols 5 to 9 and row 6 cols 19 to 21, critter at (25, 8),
  spikes (25..26, 9), door (36, 8), heart (35, 5).
- Falling below the level respawns at the start point (no game over).

## Where to add things

- New tile or enemy: a scene in `kit/scenes/` (server-run things sync with
  `Net.sync(self, [...])`), one `LEGEND` row in `kit/level.gd`, a letter in
  the level file. Pickups follow `kit/coin.gd` + `kit/pickup.gd` (hide, never
  free: node paths must stay valid).
- UI: `scenes/HUD.tscn`, filled by `kit/hud.gd` from the local hero.
- Saved state: `get_state()`/`set_state()` with plain values (see `KIT.md`).

## Traps

- The boss tile `B` is skipped (not networked). Don't key anything by display
  name; member ids come from `Net.member_of(peer_id)`.
- Only the server decides hits, stomps and pickups (`Net.is_server()`).
- Level `.txt` files must stay in the Web export's include filter.
- Leave 300 to 500 ms before a demo's first input: the level settles first.
