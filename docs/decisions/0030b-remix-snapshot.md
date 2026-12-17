# 0030b: a remix starts from one scrubbed snapshot

Status: accepted (T-30b, Dec 2026). Amends 0030.

## Problem

T-30 made a remix with `GameStore.create(fromTag)`: the remix repo fetched the
original's commit with its whole history. Everything ever committed came
along: private `.buildparty/` files beyond the recipe, and secrets deleted
before publishing (still in old commits). The remixer's party counts as the
owner, so its export skipped the gallery scrub and showed raw emails and
tokens that the original's public export hides. "Start from their world"
copied the newest save from any party of the original, which could be the
makers' private progress made after publishing.

## Decision

1. A remix repo starts with ONE commit, no parent
   (`GameStore.create({ fromSnapshot })`). It holds only what the public
   export of the published version holds: project files that pass
   `isExported` as the exact blobs (one pack of just those objects), and
   recipe files (`isRecipe`) rewritten by the gallery's `scrubFile`, the same
   function the public export uses (`publicSnapshot()` in
   `server/gamestore/src/export.ts`, `scrubRecipe` in
   `server/remix/src/snapshot.ts`; imported, never copied).
2. The link to the original is metadata only: `remixOf {gameId, version,
   ..., commit, snapshotHash}`; `commit` is now the remix's own first commit
   (the export credits only work after it), `snapshotHash` the snapshot's
   git tree id. `fromTag` with `remixOf` throws.
3. Export guard: any export of a game with `remixOf`, also by its own party,
   scrubs recipe files at paths the remix started with
   (`remixExportGuard`). Covers remixes made before T-30b too.
4. "Start from their world" uses only the save frozen with the published
   version: the newest save the makers' parties had stored (server clock)
   at or before `publishedAt`, copied once into
   `<gamesDir>/.published-worlds/<game>/<version>.json` when the gallery
   publishes (the party server hooks the publish route) or on first ask, and
   never changed. None = `hasWorld: false`, the page says "start fresh only".

## Consequences

- A remix's README credits and the gallery's chain are unchanged (both read
  `remixOf`).
- Recipe text in a remix is scrubbed for its new party too (emails and
  tokens of the original's makers are `[hidden]`). That is the point.
- Games published before this change get their world frozen on first ask,
  still bounded by `publishedAt`; if every save from before publishing was
  pruned (T-24 keeps 10 per world), they start fresh only.
