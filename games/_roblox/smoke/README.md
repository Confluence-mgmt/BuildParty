# smoke (Roblox)

The Roblox canary place (T-35): the smallest Rojo project that exercises the
whole Roblox toolchain. `tools/roblox/check.sh games/_roblox/smoke` runs
Selene, StyLua, luau-lsp, the Lune specs in `tests/` and `rojo build`.

- `src/shared/Score.luau`: pure score logic (tested without mocks).
- `src/shared/Spawner.luau`: spawns the pickup part.
- `src/server/Main.server.luau`: server Script (ServerScriptService).
- `src/client/Hud.client.luau`: client LocalScript (StarterPlayerScripts).
