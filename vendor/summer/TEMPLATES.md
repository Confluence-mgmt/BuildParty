# Summer templates on stock Godot

This file is ours; the rest of `vendor/summer/` is upstream. Tested by the
T-03 worker on 2026-12-17 with the official stock builds **Godot 4.8-stable**
(latest 4.x stable, kept for reference) and **Godot 4.6.3-stable** (the
version T-02 pins for CI, and the one the templates declare, `>=4.6`).

Method (`scripts/vendor/template_check.py` does the same for one template):
a clean copy, `godot --headless --import`, then Genex's check script
(`genex_check.gd`, loads every script, scene and resource), then the main
scene for 3 seconds (`--quit-after 180`). "yes" means every step exited 0 and
no script or parse error stopped the game. "loaded" is the number of files the
check loaded.

**Result: no template needs Summer's forked engine.** None uses a Summer-only
class, singleton or project setting; the only `summer` strings are asset
folder names. The two "partial" ones have upstream bugs in side scenes, which
we flag and do not patch. CI re-checks the three committed templates on every
PR (`tests/vendor/test_template_import.py`).

Policy: `vendored` = committed here; `on-demand` = fetch with
`scripts/vendor/sync.sh fetch summer-template-<slug>` (too big to commit);
`left out` = see the note.

| Template | Genre (Summer's summary) | Works on stock Godot 4.8 | Godot 4.6.3 | Policy | Notes |
|---|---|---|---|---|---|
| `2d-brario-platformer` | Classic side-scrolling 2D platformer starter (Platform Quest) — stomp combat, hazards, a boss, and levels authored as ASCII text files. | yes (loaded 42) | yes (loaded 42) | on-demand | Clean: import, full load and 3 s run with no script or parse errors. |
| `2d-dungeon-roguelike` | Room-based dungeon-crawl roguelike starter — ASCII room tables, melee combat, procedural floors. | no (not tested: repo not reachable) | n/a | left out | Pinned repo `SummerEngine/template-2d-dungeon-roguelike` is private or deleted. |
| `2d-grid-puzzle` | Grid-based top-down puzzle starter (GridKit), a 3D scene of unshaded textured quads: ASCII-map levels, crates, plates, keys, doors, a chasing enemy. | yes (loaded 38) | yes (loaded 38) | on-demand | Clean: import, full load and 3 s run with no script or parse errors. |
| `2d-plants-and-zombies-tower-defense` | Lane tower-defense starter in the Plants vs. Zombies style — placeable defenders, waves of lane attackers. | yes (loaded 24) | yes (loaded 24) | on-demand | Clean: import, full load and 3 s run with no script or parse errors. |
| `2d-platformer` | Hollow Knight-style 2D Metroidvania starter with CharacterBody2D combat platforming across 7 door-linked rooms, ability pickups, NPCs, quests and a boss. | yes, partial (loaded 82) | same as 4.8 | on-demand | Main game (rooms) clean. Two unused legacy scenes, `scenes/levels/level_02.tscn` and `level_03.tscn`, fail to parse (3-value `Color(...)`); nothing loads them. Upstream bug, not a fork feature. |
| `2d-rpg` | 2D top-down RPG starter built on GDQuest's open-source work — movement, interactions, and world structure. | yes (loaded 492) | yes (loaded 492) | on-demand | Clean. The Dialogic addon calls editor-only APIs when the check loads its editor scripts headless; harmless at runtime. Assets CC-BY-4.0 (credit GDQuest). |
| `2d-vampire-survivor-roguelike` | Survivors-like roguelike starter — auto-attacking hero, swarming enemies, run-based upgrades. | yes (loaded 55) | yes (loaded 55) | on-demand | Clean: import, full load and 3 s run with no script or parse errors. |
| `3d-basic` | Built-in: 3D scene with camera, light, and floor — generated locally by summer create, no download. | n/a (built into Summer's CLI, no project to import) | n/a | manifest only | Summer's CLI generates it in code; our `vendor/genex` `templates/2d` and `templates/3d` cover the same need. |
| `3d-city-kit` | Construction starter for importing and navigating large 3D city kits in Summer Engine. | yes (loaded 2) | yes (loaded 2) | vendored | Clean: import, full load and 3 s run with no script or parse errors. |
| `3d-fps-old-school` | Retro first-person shooter starter in the old-school boomer-shooter style. | yes (loaded 3) | yes (loaded 3) | vendored | Clean: import, full load and 3 s run with no script or parse errors. |
| `3d-fps-simple-animated-npc` | FPS starter with an animated NPC — first-person controller plus a rigged, animated character to build on. | yes (loaded 21) | yes (loaded 21) | left out | Clean, but **not vendored**: no LICENSE file upstream. |
| `3d-lan-multiplayer-starter` | 3D LAN multiplayer starter built on GDQuest's open-source work — host/join flow and synced players. | yes (loaded 25) | yes (loaded 25) | on-demand | Clean after first import (first import prints font-cache errors, as Godot does when a theme loads before its fonts are imported). Uses stock Godot ENet LAN, not Summer services. Assets CC-BY-4.0 (credit GDQuest). |
| `3d-open-world-explore-tps` | Third-person open-world exploration starter — camera rig, traversal, and a large explorable space. | yes (loaded 39) | yes (loaded 39) | left out | Clean, but **not vendored**: no LICENSE file upstream. |
| `3d-procedural-road-world` | Playable procedural open-world starter — generated roads and world around a drivable/walkable space. | yes (loaded 23) | yes (loaded 23) | vendored | Clean: import, full load and 3 s run with no script or parse errors. |
| `3d-racing-game` | Racing starter — drivable vehicle, track, and lap structure to build a racing game on. | yes, partial (loaded 113) | same as 4.8 | on-demand | Main game runs. Car repaint scripts `model_repaint_client.gd` and `uv_texture_repaint_client.gd` extend `repaint_client.gd`, which is missing upstream, so car customization repaint is broken. Upstream bug, not a fork feature. Needs a GPU for visuals. |
| `3d-royale-clash-type` | Card-deployment lane battle starter in the Clash Royale style: drag-and-drop units, buildings and spells, elixir economy, towers, an AI rival deck. | yes (loaded 47) | yes (loaded 47) | on-demand | Clean. 900 MB of assets; Mobile renderer. |
| `3d-third-person-controller` | 3D third-person character controller built on GDQuest's open-source work, inspired by Ratchet and Clank-style movement. | yes (loaded 88) | yes (loaded 88) | on-demand | Clean. Adapted from GDQuest RoboBlast; assets CC-BY-4.0 (credit GDQuest). |
| `3d-voxel-sandbox` | Voxel sandbox starter — chunked world, face culling, mining and building, seeded generation. | yes (loaded 46) | yes (loaded 46) | on-demand | Clean: import, full load and 3 s run with no script or parse errors. |
| `empty` | Built-in: empty 3D project with just a root node — generated locally by summer create, no download. | n/a (built into Summer's CLI, no project to import) | n/a | manifest only | Summer's CLI generates it in code; our `vendor/genex` `templates/2d` and `templates/3d` cover the same need. |
