# T-52: free asset catalog + search and import tools (library first, no keys)

- Milestone: M7 (Mike's Dec 17 directives) · Wave: now, parallel with T-34 and UI-1
- Allowed protected paths: none
- Brief: build-process/m7/T-52.md (orchestrator), research: research/art-and-roles.md Part 1, AL-1 and AL-2

## Goal

No one builds art from scratch. Workers and the Asset Scout search a catalog
of free game assets, pick one and import it into the game with its licence
and credit tracked, so remixes stay legal. Everything works with no keys.

## Files owned

- `server/assets/catalog/` (new): licence classes, asset cards, catalog index, mirror builder, source adapters, fixture packs
- `server/assets/tools/` (new): `assets.search`, `assets.get`, `assets.import`, credits, tool spec
- `server/assets/src/` image router path (Rosebud fixes only), `server/assets/package.json` test globs
- `agents/asset-maker/AGENT.md` (drop the "never download art" rule)
- `assets/library/` layout docs (`server/assets/catalog/LIBRARY.md`)
- `docs/decisions/0052-asset-licences.md`, `docs/features/assets.md`, `docs/PROGRESS.md`

The tools are plain functions plus a tool spec. T-54b or T-53 registers them
with the worker after T-34; the worker runtime is not edited here.

## Do

1. Licence policy (decision doc): A remixable (CC0, OFL for fonts); B credit
   (CC-BY 3.0/4.0, credit line stored per asset and carried into credits,
   recipe and remix chain); C private only (Fab, Mixamo, paid packs, user
   uploads; private, non-remixable, non-gallery games only); X refused (NC,
   ND, SA, GPL art, unknown, NoAI where a model would edit).
2. Catalog index builder mirroring CC0 packs into the ObjectStore (local by
   default): Kenney, Quaternius, Poly Haven (free API, unique generic
   User-Agent, attribution), ambientCG. Downloads cached and checksummed.
   Fixture packs for tests when hosts are blocked. One card per asset: id,
   source, page URL, SPDX licence, author, credit text, kind (2d, 3d, audio,
   font, texture), tags, formats, preview, size or poly count, style tags.
   The classifier refuses class X.
3. Tools: `assets.search(query, filters)` (keyword plus Haiku query
   expansion and re-rank, Claude only), `assets.get(id)`,
   `assets.import(id, gameDir)` into `assets/library/<source>/<pack>/` with
   `.import` files (GLB/glTF native, PNG sheets to SpriteFrames, OGG/WAV),
   a manifest line with class and credit; class C refused for public or
   remixable games. Credits screen data from the manifest.
4. Keyless defaults: no keys needed; generation adapters stay off; the
   placeholder stays the last fallback.
5. Router fixes from Rosebud: references as URLs, flatten transparency to
   white, background removal by flood fill from the corners, "no drop
   shadows" in prompts, reject blank outputs, unique temp files per worker.

## Acceptance checks (tests, all dry)

- Fixture packs from 4 CC0 sources are indexed; NC, SA and unknown licences are refused.
- A real `godot --import` of an imported GLB, PNG sheet and OGG (current launcher; T-26c's runGodot has not merged).
- The manifest has the credit line; class C is refused for a gallery game.
- Search returns relevant results, with the Haiku re-rank mocked.
- Router fixes each have a unit test.

## Out of scope

- Licence enforcement at publish and remix, bring your own assets (T-52b).
- Asset browser UI (UI-8 / AL-3), style frames from real assets (AL-4), paid generation (AL-5).
- Registering the tools with the worker runtime (T-54b / T-53).
