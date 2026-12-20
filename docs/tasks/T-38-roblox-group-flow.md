# T-38: Roblox in the group flow

- Wave: 4 (M5) · Depends on: T-36 (kits, merged), T-37 (Roblox gates and publish, PR 101) · Milestone: M5
- Allowed protected paths: none
- Runs in parallel with T-44

## Goal

A group can pick Roblox as the target in realize. The same ideate, realize
and implement flow then starts from a Roblox kit, splits the work into
Roblox lanes, builds on the Roblox adapter, and hands the group a `.rbxl`
to open in Roblox Studio (and "Publish to Roblox" once T-37's keys exist).
Godot flows do not change.

## Files

- `server/flow/src/` (engine.ts, kits.ts, outputs.ts, types.ts) and
  `server/flow/schema/`: the target question lives here (the brief said
  `app/flow/`, which is only the text client for this API). New option
  "Roblox", a Roblox kit step asked only after it, the Roblox GameSoul and
  plan, platform `roblox`.
- `server/agents/producer/`: Roblox lanes (gameplay, world, UI, data), the
  realize step list.
- `server/app/src/`: the build step prepares the game on the game's engine,
  publishes a Roblox build as a download page with the `.rbxl`, skips the
  live world for Roblox games; export adds the `.rbxl`.
- `packages/protocol/`: additive `session.engine` and
  `session.build.download` / `session.build.publish` fields.
- `app/web/party/`: the target badge, the download and publish card with
  the 3-step guide, live-world controls hidden for Roblox.
- `server/gallery/`: the engine on game pages and in the recipe.
- Docs: `docs/features/roblox-group-flow.md`, `docs/progress/T-38.md`,
  `docs/decisions/0038-roblox-group-flow.md`.

## Acceptance checks (each becomes a test or CI step, written first)

1. The realize target question offers "Roblox" with its one-line
   explanation (builds and tests here, play in Roblox Studio or a published
   place, no live shared world yet); the recommended answer stays web.
2. Picking Roblox asks one more question, the Roblox kit, with options from
   `RobloxAdapter.kits()` (multiplayer kits only); the GameSoul and plan say
   `engine: roblox`, the kit is the Roblox kit, the platform is `roblox`, and
   the plan's setup copies `games/_roblox/<kit>/`.
3. A Godot flow is unchanged: same questions, same totals, same outputs
   (existing flow, producer and party tests still pass unchanged).
4. The Producer's rule split for a Roblox plan uses the lanes gameplay,
   world, UI and data; every task's checks are code or spec checks (no
   screenshot or demo checks).
5. The party's build step copies the Roblox kit through the Roblox adapter
   and runs the harness on it; the play page offers "Download .rbxl", a
   3-step how-to-open guide, and "Publish to Roblox" only when the publish
   key is configured. The party does not start a live world for a Roblox
   game, and the web client hides the live-world controls.
6. Mocked-model scenario in `ci` (the `roblox` job, which has the tools):
   a group picks Roblox, then the obby kit, then 2 lane tasks pass the
   gates (real Roblox build check, scripted worker and reviewer), then the
   `.rbxl` download works (a real place file is served).
7. The gallery's game page and the recipe show the engine; a remix keeps
   the engine; export returns the Rojo project zip plus the `.rbxl`.

## Out of scope

- A live shared Roblox world in BuildParty (no headless Roblox).
- Call-outs on Roblox games (no live world to point at).
- Real Open Cloud publishing (T-37's adapter, off until Mike's key).
