# 0068: asset browser, asset cards and kitbash style frames

Status: accepted (UI-8). Reversible: the panel hides without a library, the
card kind is additive, and the party server falls back to the router frames
when the library or Godot is missing.

## What we chose

- **Start from the library, change it with tools.** "Start from this" pins a
  free-library asset as a new Board card kind, `asset` (with an `asset` link
  holding the catalog id). "Change these things" becomes a task for the Asset
  Scout, not a direct server edit: the same gates, merge queue and live
  reload as any change, and the buddy's confirm first (the call-out path).
  Before a game exists the change is an idea card on the asset.
- **Won pins seed the first build, in the game folder.** When the plan is
  locked in, every pinned asset with more up than down votes (not in an open
  vote, not a revealed vote's loser; at most 4) is imported by the server
  before the first task, and named with its `res://` path in a GameSoul
  "Start from" section. Files in the folder plus the brief the workers and
  judge already read beat a Producer plan task: no extra model call, and it
  works with any plan.
- **Recolour is a deterministic tool.** A palette remap for PNGs (shift by
  offset within an RGB distance of 48) and material base colours for GLB and
  glTF, as `assets_recolour`. The copy keeps the original's licence with a
  sidecar bound to its own sha256 and joins the original's manifest line, so
  T-52b's publish check and T-52c's world model gate accept it.
- **Reference edits only with a key.** The option is shown but off, and the
  server refuses it unless `OPENAI_API_KEY` or `FAL_KEY` exists (Mike's rule:
  no image key for now).
- **Style frames are kitbashed.** Per option, up to 3 packs whose style tags
  fit the preset (then any pack of the dimension), 2 assets each, rendered in
  one sandboxed Godot run under Xvfb in the option's palette. The router
  (generated or placeholder) is used only for an option no pack fits.
- **Asset cards are never default vote candidates.** `tally` counts them
  only when a vote names them, so the Director's game pitch vote is unchanged.
- **Protocol stays 5.** Two enum values are added to card and link kinds;
  no message changes.
- **Previews are public.** `/library/preview` serves only free (CC0, CC-BY)
  library previews, sniffed as PNG or JPEG, so `<img>` tags work without a
  signed link. Everything else in the library routes needs a member token.

## Why

AL-3 and AL-4 of the art-and-roles research: friends who start from real art
and tweak it get a better game sooner than prompting from scratch, and a
style vote over real frames at $0 beats placeholders. Keeping changes on the
task path means a bad recolour fails a gate instead of breaking the world.

## Alternatives

- Recolour on the server at pin time (no task): fast, but skips gates and
  the Scout's wiring into scenes, so the new copy would be unused.
- Generated style frames (T-25 router): needs a paid key, costs per vote.
- A separate "asset vote" kind in the protocol: needs a version bump and
  Director changes; naming the cards in a `pitches` session works today.
