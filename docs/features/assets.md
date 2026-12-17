# Assets

## What it does

One asset router makes style frames, sprites, tiles, UI and icons for a game.
With no image key (the case now) it makes deterministic placeholders in the
style bible's palette, so nothing blocks.

## How it works

- `server/assets/src/`: `router.ts` (`AssetRouter.generate()`, per-party
  limit with reserve and settle, one retry, fallback to the placeholder,
  reuse by key), `providers/` (`openai-images`, `fal`: off without their keys;
  placeholder), `post.ts` (key-out, trim, power-of-two tiles), `godot.ts`
  (`.import` files), `manifest.ts` (`.buildparty/assets.json`),
  `style-frames.ts` (the realize style vote). CLI `server/assets/bin/assets.mjs`.
- Prompt `agents/asset-maker/AGENT.md`.
- Decision: [0025](../decisions/0025-asset-router.md).

## How to test it

- `make assets-test` (real `godot --import`). Live: `make assets-live` (paid,
  needs an image key).

## Limits

- No image key by Mike's choice. Free asset libraries (Kenney, Godot Asset
  Library, itch, Fab) are not aggregated yet: T-52 after the art research.

## Borrowed from

Provider APIs only; the asset manifest records each asset's licence.
