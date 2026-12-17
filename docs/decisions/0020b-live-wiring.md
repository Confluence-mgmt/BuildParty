# 0020b: Hot reload wired into the party server

Status: accepted (T-20b). Builds on 0020 (hot reload), 0021 (call-outs),
0022 (game hosting) and 0023 (merge queue).

## Decision

- **One `LiveWorlds` per app** (`server/app/src/live.ts`) owns a
  `LiveReload`. Every start of a party's world goes through it
  (`GameManager` `beforeStart`): when the party's own game folder
  (`<gamesDir>/<slug>`, where the studio merges) has the Reload addon, the
  world runs that folder as a tracked build (`v1`, `v2`, ...); otherwise it
  runs the image's build, as before. Edgegap worlds are never tracked.
- **A merged change goes live from the harness run.** The app's harness
  runs are child processes, so the wiring wraps the party's `HarnessRunner`:
  a passed run calls `LiveWorlds.merged()`, which applies it with
  `revertOnFailure`. A change that cannot go live is taken back out of the
  game folder (the folder always matches the world), and the run counts as
  failed, so its task goes back to the queue. In-process callers
  (`runHarness({ onMerged })`) get the same: the harness puts the merged
  files back when the hook says the reload failed, and a hook that throws
  is logged and ignored (no world: the next start runs the folder).
- **No world, no error.** A merge for a party whose world is off is queued
  by LiveReload (or, untracked, simply runs at the next start).
- **Party events** are protocol message `world` (additive, still v3):
  `world.reloading` (what, who, path, task), `world.reloaded` (version,
  duration, path), `world.reload_failed` (reason, rollback version). The web
  shows a toast; the Board gets a `World` status line and a notice.
- **"Fixed" waits for the version with the fix.** The call-out router has
  `waitForWorld` on when hot reload is wired. `worldUpdated(taskIds)`
  announces only those tasks (a reload that lands before the router marks
  its task done is remembered); a world start announces every waiting one.
  A fix that passes its gates but fails to go live is "still being worked
  on", not "didn't pass its checks".
- **Patch files are members-only.** `GET /patches/:party/:file` needs the
  party's game token (`X-BP-Game-Token`, which Reload sends from what Net
  joined with) or a member or host token; 403 otherwise. Names carry 128
  random bits.
- **One merge queue per game.** `GameQueues` (server/mergequeue) refuses a
  second queue on the same game or the same folder; `LiveWorlds.queues` is
  the app's registry.

## Fixes that came with it

- A failed live patch that also added a script reported `rolled_back:
  false` (the undo check loaded the added, broken file). Reload now checks
  only the files that existed before and withdraws added ones.
- An autoload that uses a class by its `class_name` now counts it (and what
  it uses) as held: a change to it takes the restart path.
- A restarted server listed its live patches but ran the old code: Godot
  loads the main scene before any autoload's `_ready`, so the patches are
  now mapped in `_init`.
- The merge queue's live step is inside the promise chain, so an adapter
  that throws synchronously still rolls the folder back.
- Undo is scoped and careful: a failed reload puts back only the change's
  own files (`files`), and only where the folder still holds the bytes it
  read; newer bytes from another lane are kept (`keptNewer`). The harness
  undo of a merge follows the same rule.

## Not done

- The app does not run the harness with `submit` (the merge queue) yet: its
  harness is a child process. The queue registry and `liveTarget()` are
  ready for it.
- Kits do not register the Reload addon yet, so a party's game only hot
  reloads when its folder has it. Web clients restart into the image's
  build on the restart path (per-party web builds are needed).
