# Roblox in the group flow

The party can pick **Roblox** as the target in the realize vote. BuildParty then
builds and tests a Roblox place here, and the friends play it in Roblox Studio
(or a published place once Open Cloud keys exist). There is no live shared world
for Roblox in M5. Task: [T-38](../tasks/T-38-roblox-group-flow.md), decision
[0038](../decisions/0038-roblox-group-flow.md).

## What it does

- **Target question:** a fourth option "Roblox: builds and tests here, then you
  play it in Roblox Studio or a published place (no live shared world yet)".
  The recommended default stays web (Godot).
- **Roblox kit question** (only after Roblox wins): obby, arena or tycoon, from
  the kits in [Roblox starter kits](roblox-kits.md). The genre picks the
  recommended kit (platformer to obby, shooter/survivor to arena, sandbox or
  tower defense to tycoon).
- **Lanes:** gameplay, world, UI and data (`ROBLOX_LANES` in
  `server/agents/producer/src/producer.ts`), split by the Producer rules and
  the model prompt (`ROBLOX_RULES`).
- **Play:** the Now panel shows a "Roblox build" card instead of the live world:
  a **Download .rbxl** link, a 3-step "how to open it" guide and the Publish to
  Roblox status (off until the T-37 keys are set). Live-world controls are
  hidden and a join-world request gets the `no-live-world` notice.
- **Gallery and recipe:** every card and recipe carries `engine`
  (`godot` or `roblox`); Roblox cards show a Roblox tag.
- **Remix** keeps the engine: the realize vote auto-settles target and kit
  ("Kept from the original game").
- **Export** returns the Rojo project zip plus `<slug>/<slug>.rbxl`
  (header `x-roblox-place: included`, or the reason it was not built).

## How it works

- Flow: `server/flow/src/engine.ts` (step `robloxKit`), `kits.ts`
  (`ROBLOX_KITS`, `kitFolder` = `games/_roblox/<slug>`), `outputs.ts`
  (`robloxPlan()`: every task's acceptance is a named Lune spec, e.g.
  `test: "CoreLoop.spec.luau"`). Schemas branch on `engine: roblox`.
- Gates: Roblox games run the real Roblox checks as the build gate; the
  playtest gate is `skipped` (new `GateResult`), which the Board accepts as done
  when build and reviewer pass.
- Party server: `server/app/src/robloxbuild.ts` (`RobloxPlayBuilder` writes the
  `.rbxl` and a download page; builds live outside `/tmp` because the Roblox
  sandbox has a private `/tmp`). `agents.ts` routes Roblox tasks straight to the
  harness (no merge queue or live reload).
- Web: `app/web/party/src/components/RobloxBuild.tsx`, `lib/roblox.ts`.

## How to test it

- `make roblox-test` (CI job `roblox`) runs `server/app/tests/roblox/`:
  a two-friend party with fake models picks Roblox and the obby kit, two lane
  tasks pass the real Roblox build gate and the reviewer, the `.rbxl` download
  works; plus the export zip test.
- Unit tests: `server/flow/tests/roblox.test.ts`,
  `server/agents/producer/tests/roblox.test.ts`,
  `packages/board/tests/skipped-gate.test.ts`,
  `server/gallery/tests/roblox.test.ts`, `app/web/tests/unit/roblox.test.tsx`.
  Godot flows run unchanged in the existing suites.

## Limits

- No live shared world and no call-outs for Roblox.
- The Publish button only shows status until T-37's Open Cloud publish lands
  on main; then it calls `publishPlace`.
- Real in-party workers (`BP_WORKERS=real`) need T-37's non-visual gates for
  Roblox; until then Roblox tasks use the scripted harness.

## Borrowed from

Nothing new is vendored. The download-and-open guide follows Roblox's own
"open a place file in Studio" steps; the kits and toolchain come from T-35/T-36.
