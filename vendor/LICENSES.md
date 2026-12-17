# Vendored sources and licenses

Every borrowed source, pinned to a full commit SHA. The machine-readable copy
is `vendor/sources.json`; `vendor/manifests/<name>.tsv` lists the git blob id
of every committed file, and `scripts/vendor/sync.sh check --upstream` proves
the copy is byte-identical to the pinned commit (a test runs it in CI).

Allowed licenses: MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, and for art
assets CC0-1.0 and CC-BY-4.0. All of them allow commercial use and
modification; CC-BY-4.0 and the MIT/Apache notices require credit, so keep
each folder's LICENSE and NOTICE files and credit GDQuest where a template
says so.

| Name | Source | Commit | License | Path | Policy | What we use | Added in |
|---|---|---|---|---|---|---|---|
| `summer` | https://github.com/summerengine/summer | `1980257964b815c852d20bcb4c90b565ec19d988` | MIT | `vendor/summer` | vendored | 11 game-design and process skills (adapted into .claude/skills/), the template pin manifests | T-03 |
| `genex` | https://github.com/genex-games/genex-desktop | `9b4e4b2e4c8bd0364d2f9365a489b32c3047ab65` | MIT + CC-BY-4.0 | `vendor/genex` | vendored | Godot plugin: tools (new-game, check, run-scene, screenshot, class-reference, web-export), GDScript runners, addons, godot and godot-multiplayer skills. CC-BY-4.0 covers only src/plugins/godot/icon.svg (Godot logo redraw) | T-03 |
| `opengame` | https://github.com/leigest519/OpenGame | `c9bea37786af524bf3bbe802f2b67d23816fa5c0` | Apache-2.0 | `vendor/opengame` | vendored | Debug Skill protocol description and seed entry format only (no Phaser code); see docs/decisions/0003-debug-protocol.md | T-03 |
| `summer-template-2d-brario-platformer` | https://github.com/SummerEngine/template-2d-brario-platformer | `cf7426cdd48f243e501396530ccaf8549c4951ad` | MIT | `vendor/summer/templates/2d-brario-platformer` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-2d-brario-platformer`. | T-03 |
| `summer-template-2d-grid-puzzle` | https://github.com/SummerEngine/template-2d-grid-puzzle | `f8433fddeb63f2e62db05fd84cf0516cea49431d` | MIT | `vendor/summer/templates/2d-grid-puzzle` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-2d-grid-puzzle`. | T-03 |
| `summer-template-2d-plants-and-zombies-tower-defense` | https://github.com/SummerEngine/template-2d-plants-and-zombies-tower-defense | `83e79fa573986973aef590cebed290f097de339e` | MIT | `vendor/summer/templates/2d-plants-and-zombies-tower-defense` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-2d-plants-and-zombies-tower-defense`. | T-03 |
| `summer-template-2d-platformer` | https://github.com/SummerEngine/template-2d-platformer | `ad9d630499c9ec79bff73eec41d24d108b4ce2be` | MIT | `vendor/summer/templates/2d-platformer` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-2d-platformer`. | T-03 |
| `summer-template-2d-rpg` | https://github.com/SummerEngine/template-2d-rpg | `7253cf527fc260824c1b10854f7e68e36995396c` | MIT + CC-BY-4.0 | `vendor/summer/templates/2d-rpg` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-2d-rpg`. | T-03 |
| `summer-template-2d-vampire-survivor-roguelike` | https://github.com/SummerEngine/template-2d-vampire-survivor-roguelike | `53197b89710d2212a3b9e117e59cfe897db1e2af` | MIT | `vendor/summer/templates/2d-vampire-survivor-roguelike` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-2d-vampire-survivor-roguelike`. | T-03 |
| `summer-template-3d-city-kit` | https://github.com/SummerEngine/template-3d-city-kit | `2635fc8372435940e6b7415934fe0c2896c8c967` | MIT | `vendor/summer/templates/3d-city-kit` | vendored | Godot template (see vendor/summer/TEMPLATES.md) | T-03 |
| `summer-template-3d-fps-old-school` | https://github.com/SummerEngine/template-3d-fps-old-school | `5a1ef4b86a900f72607cfa755fb38afc3163bcc6` | MIT | `vendor/summer/templates/3d-fps-old-school` | vendored | Godot template (see vendor/summer/TEMPLATES.md) | T-03 |
| `summer-template-3d-lan-multiplayer-starter` | https://github.com/SummerEngine/template-3d-lan-multiplayer-starter | `f4207b6462ad887c1d727078b67302179908012d` | MIT + CC-BY-4.0 | `vendor/summer/templates/3d-lan-multiplayer-starter` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-3d-lan-multiplayer-starter`. | T-03 |
| `summer-template-3d-procedural-road-world` | https://github.com/SummerEngine/template-3d-procedural-road-world | `31494077cfad5a9c44685deb767d891ec68f2f05` | MIT | `vendor/summer/templates/3d-procedural-road-world` | vendored | Godot template (see vendor/summer/TEMPLATES.md) | T-03 |
| `summer-template-3d-racing-game` | https://github.com/SummerEngine/template-3d-racing-game | `8305f5e68a5888e0f6053ca8ef5d7a0bd041aa79` | MIT | `vendor/summer/templates/3d-racing-game` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-3d-racing-game`. | T-03 |
| `summer-template-3d-royale-clash-type` | https://github.com/SummerEngine/template-3d-royale-clash-type | `31f08ad07ac24f578b01c957e2219efbbfe655cf` | MIT | `vendor/summer/templates/3d-royale-clash-type` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-3d-royale-clash-type`. | T-03 |
| `summer-template-3d-third-person-controller` | https://github.com/SummerEngine/template-3d-third-person-controller | `694b6ae5eb9f4fc4df1f60b20d57aab82e94216a` | MIT + CC-BY-4.0 | `vendor/summer/templates/3d-third-person-controller` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-3d-third-person-controller`. | T-03 |
| `summer-template-3d-voxel-sandbox` | https://github.com/SummerEngine/template-3d-voxel-sandbox | `2b31cf12761b2d00d5268c2056d0c0706f6ad54e` | MIT | `vendor/summer/templates/3d-voxel-sandbox` | on-demand | Godot template (see vendor/summer/TEMPLATES.md) Not committed (too big); `scripts/vendor/sync.sh fetch summer-template-3d-voxel-sandbox`. | T-03 |
| `gut` | https://github.com/bitwes/Gut | `c80954f47bed74a0a2c471d472c0389f98e0a8f6` (tag v9.6.1) | MIT | `games/*/addons/gut/` (fetched by `scripts/ci/install-gut.sh`, not committed) | fetched by CI | GDScript unit test addon (T-02). License: `addons/gut/LICENSE.md` in the fetched copy. | T-02, row added in T-03 |
| `superpowers` | https://github.com/obra/superpowers | `522986dabe61efd8bee711a6ffe30df679cf6195` | MIT | (none) | credit only | Upstream of Summer's brainstorming, writing-plans and verification-before-completion skills. We use Summer's adapted copies; credit is in `vendor/summer/NOTICE` and each skill's header. | T-03 |

## Left out

| What | Why |
|---|---|
| Summer template `3d-open-world-explore-tps` | No LICENSE file in its repo (only Summer's manifest says MIT). Imports and runs on stock Godot; vendor it once upstream adds a license. |
| Summer template `3d-fps-simple-animated-npc` | No LICENSE file in its repo; same as above. |
| Summer template `2d-dungeon-roguelike` | Its pinned repo is not publicly reachable (private or deleted). |
| Summer templates `3d-basic`, `empty` | Built into Summer's CLI (no repo); only their manifests are vendored. |
| Coding-Solo/godot-mcp (MIT, `1209744fad78f3998f98c7394fd0f6ef50da5281`) | Not needed yet: Genex's Godot plugin covers the same tools. Revisit in T-05 if the harness wants an MCP server. |
| OpenGame Phaser code | Our games are Godot; only the Debug Skill protocol is used. |

Planned later: Colyseus server and its Godot GDExtension (MIT), from their
own tasks. The Genex plugin already carries Colyseus's MIT license for its
multiplayer addon (`vendor/genex/src/plugins/godot/multiplayer/COLYSEUS-LICENSE`).
