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
  a **Download .rbxl** link, a 3-step "how to open it" guide and, for the host,
  a **Publish to Roblox** button once T-37's Open Cloud keys are set (until
  then the card says which keys are missing). A publish uploads the built
  `.rbxl` with T-37's `publishPlace`, then the card links the place and every
  buddy says it is live. Live-world controls are hidden and a join-world
  request gets the `no-live-world` notice.
  Screenshot: [the download page of a real obby build](../screenshots/T-38/roblox-download-page.png).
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
- Real workers (`BP_WORKERS=real`): `realHarnessDeps` in
  `server/app/src/realtask.ts` gives an engine with no playtester T-37's
  `nonVisualGates` (Opus reviewer on code evidence) and the
  `agents/roblox-programmer` worker role (`ENGINE_WORKER_ROLES`); no plan
  contracts (they replay scenarios). The harness keeps the lead's test
  criteria for such engines, since that reviewer reads tests by name.
- Publish: client message `publish-roblox` (host only, `confirm: true`),
  handled in `agents.ts` `publishRoblox`; status from T-37's `openCloudStatus`.
- Party server: `server/app/src/robloxbuild.ts` (`RobloxPlayBuilder` writes the
  `.rbxl` and a download page; builds live outside `/tmp` because the Roblox
  sandbox has a private `/tmp`). `agents.ts` routes Roblox tasks straight to the
  harness (no merge queue or live reload).
- Web: `app/web/party/src/components/RobloxBuild.tsx`, `lib/roblox.ts`.

## How to test it

- `make roblox-test` (CI job `roblox`) runs `server/app/tests/roblox/`:
  a two-friend party with fake models picks Roblox and the obby kit, two lane
  tasks pass the real Roblox build gate and the reviewer, the `.rbxl` download
  works, the host's Publish to Roblox is refused without keys and publishes the
  built place with them (stand-in publisher); plus the export zip test and
  `roblox-workers.test.ts` (real deps use non-visual gates and the Roblox role).
- `server/app/tests/remix-roblox.test.ts` (in `make test`, no Roblox tools):
  a remix of a published Roblox game keeps Roblox and its kit through the
  real Director and realize. The kept engine comes from the original's
  published version (`remixKeep()` in `agents.ts`), because the Director
  rewrites the remix's own `plan.json` first (debug log D-011, found by T-46).
- The M5 e2e (`make m5-e2e`) drives the pick, the gallery's engine tag and
  the remix in the browser ([M5 end to end](m5-e2e.md)).
- Unit tests: `server/flow/tests/roblox.test.ts`,
  `server/agents/producer/tests/roblox.test.ts`,
  `packages/board/tests/skipped-gate.test.ts`,
  `server/gallery/tests/roblox.test.ts`, `app/web/tests/unit/roblox.test.tsx`.
  Godot flows run unchanged in the existing suites.

## Limits

- No live shared world and no call-outs for Roblox.
- Publishing is untested against the real Roblox API until Mike adds the keys
  (docs/launch.md "Needs Mike"); the tests use a stand-in publisher.
- Real workers on Roblox have not had a paid live run yet.

## Borrowed from

Nothing new is vendored. The download-and-open guide follows Roblox's own
"open a place file in Studio" steps; the kits and toolchain come from T-35/T-36.
