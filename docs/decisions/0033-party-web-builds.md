# 0033: party builds are the real web export; freezes rebuild first

Status: accepted (T-33, Dec 2026). Amends 0015 (dry build) and 0016 (playtest freeze).

## Problem

The M4 end-to-end test (two groups publish, remix and republish) played a
published game in the gallery and found T-15's dry status page: the party
server's only `PlayBuilder` wrote "Dry build: ... A real build exports the
game here." into `<playDir>/<slug>/`, and T-16's freeze and T-29's publish
copied that page. Every published game was a task list, not a game. Also,
the freeze copied the page of the last *plan* build, so a change that went
live after it (a buddy request, a call-out) was in the version's tag but not
in its page, its stored build or the gallery.

## Decision

1. `WebPlayBuilder` (`server/app/src/webbuild.ts`) is the party server's
   default builder whenever it has Godot (`GODOT` or `BP_GODOT`; the Docker
   image sets `GODOT` and ships the Web templates). After the harness, it
   writes the dry page (task summary), then runs
   `godot --headless --export-release Web` on a copy of the game folder
   (without `.git`) and swaps the export into `<playDir>/<slug>/` in one
   rename, only when `index.html/js/wasm/pck` all exist. A failed export
   keeps the dry page, says so in the build detail and leaves
   `<slug>.export.log`. `BP_PLAY_BUILD=dry` forces the dry page,
   `BP_PLAY_BUILD=web` without Godot stops the boot.
2. `rebuiltPreview` (server/app/src/agents.ts) runs the party's builder on
   the frozen game before a playtest version's page is copied (and stored
   for the gallery). A failed rebuild logs and freezes the last build.
3. `SAFETY_MODELS` (live, fake, none) picks the publish classifier's models
   apart from `BUILDPARTY_MODELS`, so `make remix-live` runs real Haiku
   checks while the party chat stays scripted.

## Costs and limits

- A freeze waits for an export: about 6 s for the platformer kit on a CI-size
  machine, longer for big games (no progress line yet).
- Each frozen version keeps a full web build (Godot's wasm is about 36 MiB
  uncompressed) on disk or in the object store.
- Reversible: `BP_PLAY_BUILD=dry` restores the old behaviour.
