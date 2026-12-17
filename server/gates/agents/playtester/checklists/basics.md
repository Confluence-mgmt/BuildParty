# Playtest basics

| Check | Passes when |
|---|---|
| started | The main scene loads and the first frame draws. |
| no-crash | Ten game seconds pass with a clean exit (no signal, no hang). |
| no-errors | No `ERROR`, `SCRIPT ERROR` or `Parse Error` line in the log. |
| main-loop | At least 90% of the expected frames ran. |
| player-moves | Holding some movement action changes the player's motion by more than 4 px (2D) or 0.1 units (3D) versus no input. Skipped when the game has no player node or no movement actions. |

The player is the first Node2D or Node3D in the group `player`, else the
first node whose name starts with "Player". Movement actions are input map
actions whose names contain move, walk, run, left, right, up, down,
forward, back, strafe, jump or turn (the `ui_*` arrows as a fallback).
