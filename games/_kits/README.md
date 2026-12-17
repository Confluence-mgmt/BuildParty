# Multiplayer game kits (T-19)

Each folder here is a Summer Engine template made into a shared world: 2 to 6
friends play the same game through the `Net` autoload (games/_shared/net).
The question flow copies a kit into a new game folder
(`cp -r games/_kits/<kit>/. games/<game>/`) when a party picks it.

| Kit | Flow slug | Based on | Genres (party) |
| --- | --- | --- | --- |
| [platformer](platformer/KIT.md) | `mp-platformer` | 2d-brario-platformer | platformer, metroidvania |
| [arena](arena/KIT.md) | `mp-arena` | 2d-vampire-survivor-roguelike | survivor |
| [open-world](open-world/KIT.md) | `mp-open-world` | 3d-procedural-road-world | action3d |

## The kit contract

Every kit has, and `tests/games/test_kits.py` checks:

- The template's `LICENSE` and a `KIT.md` with Attribution, What changed,
  World state and Live edits.
- Only `Net`, `Persist` plus the template's own sound or game-manager autoloads.
  Gameplay sits in `kit/` scenes and scripts so a live patch (T-20) can swap
  them.
- `kit/world.tscn` as main scene. The world node has `player_count()`,
  `player_nodes()`, `state()`, `freeze()` and a `Players` child holding one
  node per peer id (node name = peer id). Each player has `display_name`,
  `input_override` (used by CI) and `get_state()`/`set_state()`.
- A `WorldState` node with `get_state()` and `set_state(state) -> bool`,
  in the group `bp_world_state`, with `STATE_VERSION` and
  `migrate_state(from_version, state)` (T-24b). States carry `kit` and
  `version`; `set_state` refuses another kit's state. Players are keyed by
  member id (`addons/bp_kit/player_roster.gd`, never by display name: two
  "Sam"s keep their own saves; the server sets it at spawn from
  `Net.member_of`, the player's verified world ticket, T-24d), each entry has `name`, and a hero gets their
  saved state back when they join. The `Persist` autoload (right after `Net`)
  saves and loads it on the game server (`games/_shared/persist/`).
- A `bp_id` meta on every node a player might point at (T-21 call-outs).
- The call-out picker in `addons/bp_callout/` (from `games/_shared/callout/`,
  copied by `scripts/game/sync_callout.py`), added by `kit/world.gd` on every
  peer but the server (`tests/games/test_callout_copies.py`, and
  `tests/test_callout_pick.gd` in each kit).
- Phone controls through `addons/bp_kit/touch_controls.gd`.
- `kit/ci.json` for `scripts/ci/kit_check.py`: a server, 2 rendered clients
  and a late headless joiner play for a few seconds, then every peer's world
  must match.

## Shared code

`games/_shared/kit/` is the source of `addons/bp_kit/` in every kit; run
`python3 scripts/game/sync_kit.py` after changing it (a test checks the copies).
`addons/bp_net/` is copied the same way by `scripts/game/sync_net.py`.

## Run one locally

`scripts/ci/check.sh games/_kits/<kit>` imports, runs GUT, the convergence
check, the web export and the screenshot. Play: start a server with
`godot --headless --path games/_kits/<kit> -- --server --port=9080 --token=T`,
then each client with `godot --path games/_kits/<kit> -- --url=ws://127.0.0.1:9080 --token=T --name=Ana`
(see `addons/bp_kit/kit_boot.gd`; a keyless local server names players
`peer-<id>`, a party world takes ids from world tickets). No flags plays offline, alone.
