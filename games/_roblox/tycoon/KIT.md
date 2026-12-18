# Tycoon kit (Roblox, T-36)

An original tycoon for up to 6 players in one Roblox server: each player
claims a plot, earns income every tick, buys items in order with buttons,
and can rebirth for a bigger income multiplier. Progress is saved per
player. Feature page: [docs/features/roblox-kits.md](../../../docs/features/roblox-kits.md).

## What is in it

| File | What it does |
|---|---|
| `src/shared/Config.luau` | Items (in order, with `requires`), income, rebirth numbers, plots |
| `src/shared/Economy.luau` | Income per tick, buying, available buttons, rebirth (pure) |
| `src/shared/Plots.luau` | Plot ownership: lowest free plot, kept until leaving (pure) |
| `src/shared/Plot.luau` | Builds the plots and shows owner, buttons and owned items |
| `src/shared/Save.luau`, `MemoryStore.luau` | Saving behind one interface; the in-memory store for specs and Studio |
| `src/shared/Sessions.luau` | One live session per user: a quick rejoin waits for the old session's leave to save (T-35b; same file in every kit) |
| `src/server/Game.luau` | Server logic with its services passed in (save, clock, plots); save migration |
| `src/server/Main.server.luau` | Wires Game to Players, button Touched events, the income loop and autosave |
| `src/client/Hud.client.luau` | HUD: cash, income, rebirths |
| `tests/*.spec.luau` | Lune specs (`tools/roblox/check.sh games/_roblox/tycoon`) |

## Stable ids (for call-outs)

`Plots` folder `tycoon.plots`; `Plot<i>` `tycoon.plot.<i>` (attributes
`Plot`, `Owner`); `Base` `tycoon.plot.<i>.base`; `Buy_<item>`
`tycoon.plot.<i>.button.<item>` (attributes `ItemId`, `Cost`); bought
items `Item_<item>` `tycoon.plot.<i>.item.<item>`; `Rebirth`
`tycoon.plot.<i>.rebirth`; the HUD label `tycoon.hud.cash`. Player
attributes: `Cash`, `Income`, `Rebirths`, `RebirthCost`, `Plot`, `SaveOk`.
Saved data (version 2): `{ cash, owned = { id, ... }, rebirths }`;
version 1 used `money`, migrated by `Game.migrate`.

## Where to add features

- New items: add to `Config.ITEMS` (`requires` an earlier id). Models for
  bought items: replace the placeholder part in `Plot.show`.
- Droppers that spawn ore and a collector: a module in `src/shared/` whose
  value maths is pure and specced; pay through `Economy` so saving and the
  HUD keep working.
- A save change: bump `Config.SAVE_VERSION` and extend `Game.migrate`.

## Limits

- Income is paid per tick, not by physical ore drops.
- A 7th player in a full server gets no plot (the HUD says so) until one frees up; the longest-waiting player gets the next free plot.
- No Roblox headless run: the button and loop wiring are checked by
  luau-lsp and the build, not run in specs. Publishing is T-37.
