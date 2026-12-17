# T-30b: remix leaks private files and private world saves (real bugs)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-30b. Allowed protected paths: none.
Run now, before T-33. It can run alongside T-31b and T-32a because the files don't overlap.

Files you own:

- server/remix/
- the create-from-remix path in server/gamestore (only that function and its helpers; don't touch the general create or id allocation, which T-32a owns)
- the export tests

Files to stay out of: server/gallery/, server/safety/, the /play route (T-31b), server/auth/, server/gamehost/, and the app middleware (T-32a).

## Bugs (proven by probe on main)

1. **Remix copies the original's whole history and files.** server/gamestore/src/store.ts:200 copies the full git history and file tree, including private .buildparty/ files and secrets that were deleted before publishing. The remixer's party also counts as owner, so its export skips the gallery scrub (server/app/src/export.ts:69). In the probe, the remix export showed the raw email and token that the original's public export hides.
2. **"Start from their world" copies the wrong save.** server/remix/src/worlds.ts:12 copies the newest save from any party that played the original. That can be a private party's save, newer than the published version.

## Fix

1. Build a remix from ONE scrubbed snapshot. It holds only:
   - the files the public export includes;
   - the published recipe files (GameSoul, style bible, plan history, assets manifest, credits).
   Produce the snapshot with the same scrub function the public export uses, and share that function rather than copying it.
   The new game repo starts with a single initial commit, with no parent history. Record remixOf {gameId, version, snapshotHash} in metadata, not as git ancestry.
2. Export for a remix owner: the owner sees their own repo, which never contained the original's private data. Add a guard anyway: any export whose repo has remixOf metadata runs the scrub over the original's paths.
3. World save for "start from their world": only the save snapshot frozen with the published version (store one at publish time if T-29 doesn't already). Never take another party's live or private saves. If no published snapshot exists, the button says "start fresh only".

## Tests (each must fail on current main)

- A remix of a game that had a secret file committed and later deleted: the remix repo has no history, and no file anywhere in it contains the secret (grep the repo, including the git objects).
- A remix owner's export doesn't contain the original's private .buildparty/ files, emails or tokens.
- "Start from their world" when a private party has a newer save: the remix gets the published version's snapshot, not the newer private one.
- The existing 3-generation credit chain test still passes, now using the metadata-based remixOf.

## Done when

- `ci` is green with the tests above. PROGRESS.md marks T-30b done.
