# 0036b: One live session per user in the Roblox kits; a test gate that needs a result file (T-35b)

Status: accepted (T-35b). Fixes the spot-check of PR 92 (T-35) and PR 100
(T-36). T-37 Roblox workers and T-38 build on both.

## Choices

- **Serialize a user's sessions instead of keying state by Player.** The
  spot-check offered two fixes for the rejoin bugs: key plots and board
  entries by the `Player` object, or make a rejoin wait for the old
  session. Keying by `Player` fixes the shared plot but not the stale save:
  the new session would still load before the old one's final save lands
  and later write over it. Waiting fixes both with one rule, in one small
  pure module (`src/shared/Sessions.luau`, identical in every kit, checked
  like `Save.luau`). State can stay keyed by UserId because at most one
  session per user is live. Cost: a quick rejoin sees no data for the time
  the old save takes (normally well under a second).
- **Wait, don't lock.** Within one server the old session always ends
  (Roblox fires `PlayerRemoving`), so a queue is enough; a cross-server
  lock in the record (ProfileStore-style owner + timestamp) is still a
  follow-up, since T-36's kits target one server.
- **The test step trusts a result file, not just the exit code.** Lune
  exits 0 when its main thread is left suspended, so any yield in spec or
  game code ended the run "green". The runner now runs every test in its
  own coroutine and fails one that is not `dead`, and `check.sh` passes the
  step only if `lune-result.json` says done with 0 failed. Either fix alone
  leaves a gap (for example a yield in an error's `__tostring`, which runs
  on the main thread), so we keep both. The runner reads the game folder
  once before any spec runs, because Lune's `fs` calls may yield.
- **Strict types are mandatory, not opt-in.** luau-lsp only reports type
  errors in `--!strict` files, so analyze now requires that header on every
  non-spec file and refuses a game `.luaurc`, `.robloxrc` or `.config.luau` (which can
  turn checking or type errors off, or declare globals). Specs may stay nonstrict, so a spec file
  may not be built into the place.
