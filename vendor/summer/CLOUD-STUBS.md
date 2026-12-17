# Hosted-service references in vendored files (stub notes)

Vendored files stay byte-identical to upstream, so the stub note for them
lives here. These files name services hosted by Summer or Genex that
BuildParty does not have and will not call: summer-board, summer-parties,
summer-matchmaking, summer-friends and the other `summer-*` services,
Summer Games hosting (summer.games), the Local Play flags of Summer's forked
engine, Genex's relay and `api.genex.games`.

BuildParty equivalents: party, Board, friends and invites come from the party
service in `server/`; rooms and matchmaking come from Colyseus rooms hosted on
Edgegap (`docs/decisions/0001-stack.md`). The adapted copies in
`.claude/skills/` carry a "BuildParty stub" note at the top.

| File | What it references | BuildParty stub |
|---|---|---|
| `vendor/summer/library/skills/multiplayer/SKILL.md` | summer-matchmaking, summer-parties, summer-friends and other `summer-*` services, Summer Games hosting | Stub note in `.claude/skills/multiplayer/SKILL.md`; use for authority and state design only |
| `vendor/summer/library/skills/multiplayer/resource.yaml` | related skills summer-matchmaking and others | Manifest only, not loaded by Claude |
| `vendor/summer/library/skills/multiplayer-state/files.md` | Summer Games hosting | Copied into `.claude/skills/multiplayer-state/` under that skill's stub note |
| `vendor/summer/library/skills/multiplayer-state/resource.yaml` | related `summer-*` skills | Manifest only, not loaded by Claude |
| `vendor/summer/library/skills/multiplayer-testing/SKILL.md` | Summer Local Play (forked-engine flags), Summer Games | Stub note in `.claude/skills/multiplayer-testing/SKILL.md` |
| `vendor/summer/library/skills/multiplayer-testing/resource.yaml` | related skills summer-friends, summer-matchmaking, summer-parties | Manifest only, not loaded by Claude |
| `vendor/genex/src/plugins/godot/skills/godot-multiplayer.md` | Genex's relay, `api.genex.games` | Stub note in `.claude/skills/godot-multiplayer/SKILL.md` |
| `vendor/genex/src/plugins/godot/addon/genex_multiplayer/identity.gd` | `api.genex.games` (player identity) | Do not ship this addon as is; a later multiplayer task points it at our own Colyseus server or replaces it |
