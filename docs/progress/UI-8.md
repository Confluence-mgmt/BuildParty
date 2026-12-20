## UI-8: asset browser + real kitbash style frames

### Done

UI-8: "pick a character, then change it" (M6 wave 2c, research AL-3 and AL-4). Asset library panel on the Stage (phone first): grid of the free T-52 library with kind, style and licence chips, search as you type, a detail sheet with the licence in plain words; "Start from this" pins an `asset` card (new card kind, additive, protocol 5) to the Board that friends vote on (▲ ▼ and UI-3's hidden vote when it names asset cards; `tally` counts them only when named); "Change these things" sends the Asset Scout a recolour (2D palette remap, 3D material colours, deterministic `assets_recolour` / `mcp__assets__recolour` tool with a hash-bound sidecar for the copy), a swap, or (only with an image key, off now) a reference edit: an idea card before the game, the call-out path (buddy confirms, then a task) after. The pinned assets the party voted for go into the game folder before the first build task (files, manifest, credits, a "Start from" GameSoul section) and are in version 1 (`server/app/tests/start-from.test.ts`). Real style frames: `KitbashStyleFrames` picks up to 3 fitting packs per option and renders a kitbash scene in sandboxed Godot under Xvfb; a keyless run yields 3 real frames at $0 (2D and 3D, real-Godot test), the router only for an option no pack fits. Routes in `server/app/src/library.ts` (T-41 inventory updated). Tests: `server/assets` (ui8 + godot kitbash), `server/app/tests/library.test.ts`, `packages/board` votes, Playwright `tests/e2e/ui8.spec.ts`. Feature page [asset-browser.md](../features/asset-browser.md), decision [0068](../decisions/0068-asset-browser-kitbash-frames.md), [task](../tasks/UI-8-asset-browser.md), screenshots in `docs/screenshots/UI-8/`.

### Notes for later tasks

- Won asset cards seed the first build in `PartyAgents.runBuild` (after the
  kit copy, before the first task): `seedStartFrom` / `wonAssetCards` in
  `server/app/src/library.ts`; `AgentDeps.library` injects a catalog in
  tests. `tests/party-run.ts` now exports `pitch`, `watchSession` and `F`.
- Asset cards are `[data-testid="card"][data-kind="asset"]`; the panel is
  `data-testid="asset-browser"`, tiles `asset-tile` (`data-asset-id`), the
  sheet `asset-sheet`, buttons `asset-pin`, `asset-change-open`,
  `asset-change-send`.
- The committed frames show the fixture packs' cubes; re-run
  `BP_KITBASH_OUT=<dir> npm run test:godot` in `server/assets` on a machine
  with the real mirror for real-art frames (UI-7's journey video).
