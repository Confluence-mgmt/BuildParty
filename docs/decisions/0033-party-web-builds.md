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
   image sets `GODOT` and ships the Web templates). After the harness it runs
   `godot --headless --export-release Web` on a copy of the game folder
   (without its own `.git` and `build/`) in a dot-named scratch folder next to
   `<playDir>/<slug>/` (not served), and swaps the export in with two renames
   on the same file system, only when `index.html/js/wasm/pck` all exist.
   The dry page is written only when there is no web build yet. A failed
   export keeps the last good web build and reports `ok: false`; its log goes
   to `<data>/build-logs/<slug>.export.log`, never under `/play`.
   `BP_PLAY_BUILD=dry` forces the dry page, `BP_PLAY_BUILD=web` without
   Godot stops the boot.
2. Game code is agent-written (and, after a remix, another party's), and a
   headless export runs `@tool` scripts and editor plugins. So the export
   runs in its own user and PID namespace (`unshare --user --map-root-user
   --pid --fork --mount-proc`, then `setpriv` drops every capability so its
   /proc stays private: the server's process, whose environment holds every
   secret, is out of sight; even with the host's /proc, the kernel refuses a
   child user namespace reading it), with a minimal environment (PATH, its own
   HOME and config, the real data home for the templates), `prlimit` caps
   (900 CPU seconds, 2 GiB files) where `prlimit` exists, in its own process
   group killed whole after 5 min (a leftover child cannot hold the queue),
   and one export at a time per server. Where the host refuses user
   namespaces the export still runs, and the server logs a WARNING once.
3. `rebuiltPreview` (server/app/src/agents.ts) builds a playtest version's
   page from the frozen tag (`git archive bp-v<n>` into a temp folder) before
   it is copied and stored for the gallery. A failed rebuild logs and freezes
   the last build.
4. `SAFETY_MODELS` (live, fake, none) picks the publish classifier's models
   apart from `BUILDPARTY_MODELS`, so `make remix-live` runs real Haiku
   checks while the party chat stays scripted.

## Costs and limits

- No memory cap (Godot reserves a large address space), and the game's code
  can still read files the server's user can read (the data folder): a
  file-system sandbox (T-05's ProcessSandbox or bwrap) is a follow-up
  before going public.
- A freeze waits for an export: about 6 s for the platformer kit on a CI-size
  machine, longer for big games (no progress line yet).
- Each frozen version keeps a full web build (Godot's wasm is about 36 MiB
  uncompressed) on disk or in the object store.
- Reversible: `BP_PLAY_BUILD=dry` restores the old behaviour.
