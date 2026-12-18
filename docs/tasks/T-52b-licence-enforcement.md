# T-52b: licence enforcement at publish and remix + bring your own assets

- Milestone: M7 (Mike's Dec 17 directives) · Wave: after T-52 (PR 79)
- Allowed protected paths: none
- Brief: build-process/m7/T-52b.md (orchestrator), research: research/art-and-roles.md AL-6 and AL-7

## Goal

T-52 tracks a licence class and credit line for every library import. This
task makes those classes hold: a game with a private-only (class C) asset
cannot go public or be remixed, a refused (class X) asset never ships, class B
credits show on the game page, in the export and in every remix, and friends
can bring assets they own as class C.

## Files owned

- `server/safety/src/licence.ts` (new): the licence check inside PublishChecks
- `server/remix/` credit carry-over (additive)
- `server/assets/uploads/` (new): upload route and storage
- the credits component in `app/web`
- `docs/features/assets.md` (update), `docs/decisions/0052b-licence-enforcement.md`, `docs/PROGRESS.md`

## Do

1. Publish check: refuse class C assets in public or remixable games, and
   refuse any class X asset that slipped in. Each issue names the asset and
   the fix (swap it for a library asset, or keep the game private).
2. Credits page: generated from the manifest, on the game page and in the
   export README. Class B credit lines are required.
3. Remix: credit lines carry over, and a remix of a game with class B assets
   keeps them.
4. Bring your own assets: upload a GLB, PNG or OGG you own (Fab, Mixamo, a
   paid pack). It is stored as class C, the game is marked private and not
   remixable, with a clear notice. Size limits and the T-41 rate limits apply.

## Acceptance checks (tests, all dry)

- Publishing with a class C asset is refused with a friendly reason.
- Class B credits appear on the credits page, in the export and in the remix.
- An upload is imported, and then publishing is refused.

## Out of scope

- Asset browser UI (UI-8), registering asset tools with workers (T-54b/T-53).
- Re-checking licences of games published before this task (none have library assets yet).
