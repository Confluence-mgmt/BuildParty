# 0025: Asset router for 2D images (T-25)

Status: accepted (M3 wave 1). Revisit after the first `assets-live` run and
the first party playtest with real images.

## Decision

- **One interface.** `AssetProvider.generate()` for every 2D image kind
  (style-frame, sprite, tile, ui, icon) behind `AssetRouter`
  (`server/assets/`). 3D, animation and audio come later as adapters with the
  same shape (M3 DECISION, Assets).
- **Providers, active only with their key.** `openai-images`
  (`OPENAI_API_KEY`; GPT Image `gpt-image-2.5-flare`, low quality; real
  transparency; output belongs to the customer under OpenAI's terms) and
  `fal` (`FAL_KEY`; FLUX.1 schnell, Apache-2.0 weights, fal states commercial
  use is included; $0.003 per megapixel). Both APIs checked against their
  docs on 2026-12-17; `gpt-image-1` was shut down on 2026-10-23, so it is not
  the default. Order per kind: OpenAI first for frames, sprites, UI and icons
  (follows long style rules, transparent output), fal first for tiles
  (cheap). Guess, revisit after live runs.
- **Placeholder, always last.** No key, budget spent, or every provider
  failed: a deterministic SVG of palette-only shapes plus a label, rendered
  with sharp. Same request, same bytes. Nothing ever blocks on images.
- **Budget per party.** `AssetBudget` reserves a provider's estimate before
  the call (so parallel frames cannot overshoot together) and settles to the
  real cost. Default $1 (`BP_ASSET_BUDGET_USD`, a guess); T-15 should carve
  it from the host's party budget. One retry per provider, then the next.
- **Reuse.** A reuse key (kind, prompt, style hash, size, transparency) in
  the manifest returns the saved file instead of paying again. A saved
  placeholder is reused only while no paid provider is available; once a
  key exists, the same request draws a real image under the same file name.
- **sharp (Apache-2.0)** for decode, trim, resize, key-out and SVG
  rendering: prebuilt binaries from npm, no system packages.
- **Godot import.** Game assets go to `assets/generated/<kind>/` with a
  `.import` (texture importer, lossless, no mipmaps). Proven by a real
  `godot --import` test. Style frames live in `.buildparty/style-frames/`
  with a `.gdignore`: they are for people, not the game.
- **Manifest** `.buildparty/assets.json` (version 1): every asset's file,
  res path, provider, model, prompt, seed, cost, license note, size, hashes,
  time, and the fallback note.
- **Style frames on the Board.** `AssetStyleFrames` fills T-14's
  `StyleFrameProvider`; `RealizeSession` posts each frame as a Director card
  with `imageUrl` when the art style vote opens. A frame failure never blocks
  the vote (text options only).

## Guesses to check

- OpenAI cost per low-quality image ($0.02 square, $0.03 wide) is an estimate
  (`OPENAI_IMAGE_COST_USD` overrides); the docs page read did not list it.
- Corner-colour key-out works for flat backgrounds only; a matting model
  (fal has background-removal endpoints) is the upgrade if sprites come back
  with busy backgrounds.
- A failed paid call refunds its whole reservation; a call that timed out on
  our side may still have been billed, so the budget can under-count.
- The manifest write is atomic per file but not locked: two processes
  writing the same game's manifest at once can lose a line. One router per
  party (T-15) avoids it; add a lock file if parallel workers call the CLI.
