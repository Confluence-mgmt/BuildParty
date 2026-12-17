# T-25: asset router (2D first) and real style frames

- Wave: M3 wave 1 (with T-18) · Depends on: T-14 · Milestone: M3
- Allowed protected paths: .github/workflows/harness-live.yml

## Goal

Agents can make 2D images that follow the group's style bible, and the
realize step shows 3 real style frames to vote on. Nothing blocks when no
image keys are set.

## Files

- `server/assets/` (router, providers, post-processing, Godot import,
  manifest, style frames, CLI, tests, README)
- `agents/asset-maker/AGENT.md`
- The style-frame extension point T-14 left in `server/agents/producer/`
  (interface plus posting the frames as Board image cards; no other logic)
- `Makefile` targets `assets-test` (in `make test`) and `assets-live`;
  suite `assets` in `.github/workflows/harness-live.yml`
- `docs/decisions/0025-asset-router.md`

## Do

1. `AssetProvider` interface: generate({kind: style-frame | sprite | tile |
   ui | icon, prompt, styleBible, size, transparent}) returns {file,
   provider, model, cost, seed}. A router picks a provider by kind and
   available keys, with a per-party budget and a retry.
2. Providers: openai-images (`OPENAI_API_KEY`), fal (`FAL_KEY`, FLUX.1
   schnell, Apache-2.0), placeholder (deterministic, no key, palette-correct
   shapes and labels from style-bible.md). Check each API's current docs and
   that commercial use is allowed.
3. Post-processing: trim, power-of-two tiles, background removal for
   transparent sprites (provider option or alpha key), import into the
   Godot project with a .import config.
4. Manifest: `games/<slug>/.buildparty/assets.json` with file, provider,
   model, prompt, seed, cost and license note.
5. `agents/asset-maker/AGENT.md`: follow the style bible, reuse before
   generating, stay within the budget, record every asset.
6. Style frames: the Art Director asks for 3 frames, which appear on the
   Board as image cards (`Card.imageUrl`) for the style vote.
7. Tests in `ci`; live suite `assets-live` (under $1).

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green. Keyless runs produce placeholder frames and sprites end to end:
  `server/assets/tests/style-frames.test.ts` runs the realize step with the
  router and no keys, ends with 3 image cards on the Board, 3 frames in the
  manifest and a sprite in the voted style.
- Router, budget, retry, reuse, post-processing and manifest:
  `server/assets/tests/router.test.ts`; providers on a mocked fetch:
  `providers.test.ts`; placeholder: `placeholder.test.ts`; real Godot import
  of every game kind: `tests/godot/import.test.ts`.
- With a key, `make assets-live` creates 3 frames and a manifest.
- PROGRESS.md updated, including "Needs from Mike (optional):
  OPENAI_API_KEY or FAL_KEY". T-25 done.

## Out of scope

3D, animation, audio (later adapters with the same interface); serving the
frame files over HTTP from the party server and wiring `AssetStyleFrames`
into the PartyRoom (T-15); the Docker image's install of `server/assets`
(with that wiring).
