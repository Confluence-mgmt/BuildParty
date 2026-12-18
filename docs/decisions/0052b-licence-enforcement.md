# 0052b: licence classes enforced at publish and remix; bring your own is private only

Status: accepted (T-52b, building on [0052](0052-asset-licences.md)).

## Decision

1. **Class C never enters the gallery, at any visibility.** 0052 said "not
   in the gallery". A private gallery entry can be switched to link or
   public later by `POST /api/gallery/:slug/visibility` without a new check,
   so the only safe rule is to refuse the publish itself. "Keep it private"
   means play it in the party, not publish it.
2. **The check runs twice.** Inside T-31's PublishChecks
   (`server/safety/src/licence.ts`, before any model call, so a refused game
   costs nothing) and in the gallery publish route before the checks, so a
   server running the stub checks still refuses.
3. **Classes are re-read, not trusted.** A manifest line's `spdx` is run
   through the T-52 classifier again: a line hand-edited from C to A, or a
   CC-BY line marked A (which would drop a required credit), is refused.
   Files under `assets/uploads/` (any case) are class C whether listed or
   not, and a line whose files sit there is class C whatever class it
   claims; files
   under `assets/library/` that no line covers have an unknown licence and
   are refused.
4. **Private only is derived, not a flag.** A game is private only while
   its files hold a class C asset. No toggle to forget or flip.
5. **Remix credits are frozen.** `remixOf.assetCredits` holds the
   original's required CC-BY lines (its own plus inherited) at remix time.
   The page and export show the union of the version's manifest lines and
   the frozen ones, so a remix that drops the manifest line still credits
   the asset (over-crediting is harmless; under-crediting breaks CC-BY).
6. **Uploads:** GLB 2.0, PNG and Ogg only, type from the bytes, the person
   ticks "I own this or have a licence for it", stored as
   `LicenseRef-User-Upload` class C, credited to the uploader's display
   name. Route class `upload` with a 21 MB body cap, per-member limiter.

## Alternatives not taken

- A `private` flag in the game meta: can drift from the files; deriving it
  from the files can't.
- Allowing class C in private gallery entries: needs a re-check on every
  visibility change and on remix; refusing the publish is simpler and
  matches 0052.
- Stripping class C files from public exports automatically: the game
  would break (missing models) and players would not know why.
