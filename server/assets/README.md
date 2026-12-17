# Asset router (T-25) and free asset catalog (T-52)

**Library first:** `catalog/` mirrors free CC0 packs (Kenney, Quaternius,
Poly Haven, ambientCG) with licence classes, and `tools/` gives agents
`search`, `get`, `import` and `credits`. See `docs/features/assets.md` and
decision 0052. The router below is the fallback when nothing fits.

One `generate()` for every 2D image the agents need: style frames, sprites,
tiles, UI and icons. Decision: `docs/decisions/0025-asset-router.md`. Agent
rules: `agents/asset-maker/AGENT.md`.

```ts
import { AssetRouter, AssetBudget } from "server/assets/src/index.ts";
const router = new AssetRouter({ gameDir, budget: new AssetBudget(1) });
const sprite = await router.generate({ kind: "sprite", prompt: "mushroom knight", styleBible: md });
// sprite.file, sprite.resPath, sprite.provider, sprite.model, sprite.cost, sprite.seed
```

## What happens on generate()

1. Reuse: the same kind, prompt, style, size and transparency returns the
   file already in `.buildparty/assets.json`.
2. Providers with a key, in order per kind (`PREFERENCE` in `router.ts`):
   `openai-images` (`OPENAI_API_KEY`, `gpt-image-2.5-flare` low quality,
   `OPENAI_IMAGE_MODEL` overrides) and `fal` (`FAL_KEY`, FLUX.1 schnell).
   Each is reserved against the party budget before the call, retried once,
   then the next one. `BP_ASSET_PROVIDER=<id>` forces one.
3. The placeholder (no key, $0): palette-correct shapes plus a label,
   deterministic per request. Used when no key exists, the budget is spent,
   or every provider failed; the manifest line's `note` says why.
4. Post-processing: background key-out for transparent kinds from a
   provider without transparency (corner colour), trim, tiles snapped to
   powers of two, fit to size, PNG.
5. Files: `assets/generated/<kind>/<name>.png` plus a Godot `.import`
   (lossless, no mipmaps). Style frames go to `.buildparty/style-frames/`
   with a `.gdignore`, so Godot skips them.
6. Manifest line: file, resPath, provider, model, prompt, seed, cost,
   license note, size, style hash, reuse key, time, note.

## Style frames

`AssetStyleFrames` is the Art Director's `StyleFrameProvider` (T-14): one
frame per style option, drawn in that option's palette, returned with a URL.
`RealizeSession` posts each as a Director image card (`Card.imageUrl`,
title "Style a: ...") when the art style vote opens. The URL defaults to
`BP_ASSET_BASE_URL` (else `http://localhost:2567/game-files/<game>/`) plus
the file path; pass `urlFor` to change it. T-15 wires it:

```ts
new RealizeSession({ ..., frames: new AssetStyleFrames({ router, gameDir }) });
```

## Tests

- `make assets-test` (in `make test`): typecheck, router, budget, manifest,
  providers on a mocked fetch, placeholder, CLI, keyless realize run with
  three frames on the Board, and a real Godot import of every kind (installs
  the pinned Godot on CI).
- `make assets-live`: three real frames with whichever key exists, under $1;
  skips without `OPENAI_API_KEY` and `FAL_KEY`. harness-live suite `assets`.
