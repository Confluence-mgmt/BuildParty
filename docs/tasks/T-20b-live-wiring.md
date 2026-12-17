# T-20b: wire hot reload into the party server and players' worlds

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-20b. Allowed protected paths: none.
Wave 4b: run after T-23 merges, because T-23 hooks the merge step into livereload. Run it alone, before T-26.

Files you may touch:

- the party server's world wiring in server/app/ and server/gamehost/ (hook points only);
- server/livereload/ and games/_shared/reload/ (for the event hooks and the required fixes below);
- harness.ts onMerged (for required fixes 1 and 2 only; leave the T-23 merge queue logic alone);
- the app/web world screen;
- T-21's call-out router notify step.

## Scope

These are PROGRESS.md follow-ups 1 and 8 from T-20 and T-21. Read both entries and treat them as the acceptance list.

## Required fixes from the PR 43 spot-check (do these first, each with a test)

1. **Latent bug: one bad change blocks all later updates.** When a reload fails, harness.ts onMerged keeps the merged change in the game folder and only marks the task failed. livereload.ts:179 then diffs that folder against the live world, so every later task resends the broken file and fails. Fix: on reload failure, undo the merge in the game folder (revert to the live version's commit). Or, if the change must stay for repair, record its files as failed and exclude them from later patches until a fix lands.
   - Test: a broken change followed by a good change means the good change goes live.
2. **onMerged has no try/catch.** apply() throws for an untracked party (livereload.ts:172), which would crash the harness run. Fix: catch the error, log it, and treat it as "no running world": the change applies on the next start (see Do item 4).
   - Test: a merge for a party with no world doesn't crash.
3. **The patch download route doesn't exist yet.** Patches carry a party's game code, so serve patchDir/<party>/ only to authenticated members of that party (use the member ticket or session), and return 403 otherwise. Patch file names must not be guessable from version numbers alone.
   - Test: a member gets 200, a non-member or another party's member gets 403.
4. **The undo check reuses the patch's own file list** (reload.gd:245). A broken NEW script stays loaded, the result reports rolled_back: false, and the next change is forced to restart. Fix: snapshot the set of loaded resources before the patch, and on rollback remove or unload any file the patch added.
   - Test: a patch that adds a new broken script rolls back cleanly (rolled_back: true), and the next good change live-patches.
5. **classify.ts:52 misses class_name use.** It follows preload and extends but not class_name references, so an autoload that uses a class by name gets a live patch when it needs a restart. Fix: index the class_name declarations in the project, and treat a change to a class that an autoload uses as restart-needed.
   - Test: an autoload using a changed class_name takes the restart path.
6. **Missing test:** T-16 rollback to an older version after a successful patch. Clients converge on the old version and state is kept.

## Do

1. **Wire the merge queue into players' worlds.** When T-23's merge queue lands a change for a game, the party server tells that party's running game server (T-22 GameHost) to apply it through T-20, using the live-patch path or the restart path. Connected clients then receive the reload, and late joiners get the current version.
2. **Party events.** Add these, as additive protocol changes:
   - world.reloading: what changed, who asked for it, and which path;
   - world.reloaded: version, duration, path;
   - world.reload_failed: reason, plus the rollback version.
   Show a short overlay or toast in app/web, and push them to the Board status lines.
3. **Call-out "Fixed".** T-21's "Fixed, take a look!" must wait for world.reloaded on the version that contains the fix, not for the merge. If the reload fails, the buddy says it's still being worked on.
4. **Hot reload off.** With no running world (the party is in lobby, or the world is stopped), changes apply on the next world start. No error.

## Tests

Use a docker compose or node-process test with real headless Godot on one T-19 kit and 2 clients:

- a queued change reaches both clients without a disconnect (live path), and the state is kept;
- an autoload change takes the restart path, and the clients reconnect automatically;
- a broken patch rolls back, sends world.reload_failed, and the call-out is not marked fixed;
- a late joiner gets the patched version;
- the call-out "Fixed" message is sent only after world.reloaded.

## Done when

- `ci` is green with these tests.
- PROGRESS.md marks follow-ups 1 and 8 closed, and T-20b done.
