# T-54d: the playtest gate finds a late-spawning player, never its container (high, S)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-54d.
Allowed protected paths: none.
Start: now. Runs alongside: T-54b, T-54c.
PR title: starts with "T-54d: ".
Read first: /mnt/project-files/build-process/STANDING-RULES.md (all rules apply, and they win over this brief).

## Problem

In the T-54 baseline sweep (run 50216997114), eval tasks `ow-drone-slower`
and `ow-sprint` failed every time with "player can't move ...
/root/World/Players". The open-world kit builds its terrain first and only
then spawns the hero into its `Players` container. The playtester set up at
frame 2, found no node in the `player` group yet, fell back to a name search,
matched the `Players` Node3D, and probed a container that never moves. 2 of
the 13 baseline failures, on every sweep: the gate was wrong, not the worker.

## Files you own

- `server/gates/godot/playtest.gd` (`_enter_game`, `_begin`, `_find_player` and its search)
- `server/gates/tests/godot/late-player.test.ts` (new)
- `docs/features/gates.md` (one subsection), `docs/progress/T-54d.md`, this file

Stay off: the verdict, rubric and reviewer files (T-54c), worker tools (T-54b).

## Do

1. Wait for a sure player before setting up: a 2D/3D node in the `player`
   group, or a name/script match that is a physics body or already has
   something to show. Bounded: at most `PLAYER_WAIT` (4 s of game time).
2. The name/script fallback skips containers: a node named `Players`, or one
   with a player-ish child (a spawned player, a `PlayerSpawner`, a node in
   the `player` group).
3. When setup is later than frame 2, the probe plan starts from then.

## Tests

- New real-Godot test on the open-world kit with the hero spawning 1.5 s
  late: the probe measures `/root/World/Players/1` (CharacterBody3D) and the
  gate passes with "the player responds to input". Fails on the old code.
- A hero that never spawns in time: the empty `Players` container is never
  probed, movement is skipped (not failed). Fails on the old code.
- Every existing gates test (mocked and real Godot) stays green.

## Done when

- `ci` and the `docs` job are green.
- docs/features/gates.md has the subsection, docs/progress/T-54d.md marks T-54d done.
