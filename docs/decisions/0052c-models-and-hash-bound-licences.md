# 0052c: 3D models get a licence by hash; uploads are refused by hash anywhere

Status: accepted (T-52c, building on [0052](0052-asset-licences.md) and
[0052b](0052b-licence-enforcement.md)).

## Context

PR 85's publish checks could not read `.glb` or `.gltf` files, so T-31's
content check refused every 3D model, including the CC0 library models the
T-52 catalog imports. Library-first art (Mike's direction) needs them to
publish. The opposite risk had to stay closed: 0052b knew uploads and
library files only by folder and manifest line, so a class C upload moved
to another folder with its line deleted slipped through.

## Decision

1. **A licence is bound to bytes, not to a path.** Every licence record
   carries the file's sha256: the catalog sidecar, the manifest line (it
   already had `sha256`) and the new licence ledger.
2. **Sidecar first.** The catalog import writes `<file>.licence.json` next
   to every imported file: class, SPDX id, catalog id, source, source URL,
   author, credit and sha256 (plus each dependency's sha256, such as a
   glTF's `.bin`). Borrowed from REUSE `.license` files and SPDX file-level
   licence info; the hash is our addition, so copying a CC0 sidecar next to
   a paid model does nothing.
3. **Lookup order for each model:** (a) its sidecar when the hash matches;
   (b) a manifest line with the same sha256, wherever the file now sits;
   (c) the file's own metadata (`asset.copyright`, `asset.extras.license`
   and `author` as Sketchfab exports them, the KHR_xmp_json_ld packet's
   `dc:rights` / `xmpRights:UsageTerms`), read through the same T-52
   classifier, accepted only for CC0 and flagged "unverified, from file
   metadata" (CC-BY found this way is recognised, but its credit must be in
   the asset list before it can publish, because the game page shows credits
   from the asset list only); (d) else unknown, which is class X and refused
   with the fix "swap it for a library model, or keep the game private".
4. **The ledger refuses uploads anywhere.** `storeUpload` records each
   upload's sha256 as class C in an append-only JSONL file outside the game
   (`BP_LICENCE_LEDGER`, default `data/licence-ledger.jsonl`, git-ignored).
   Any file of any type whose sha256 is in the ledger (or equals an upload
   line's sha256) is refused at publish and remix, whatever its name or
   folder, even when its sidecar and manifest line are gone or forged.
   *Justification (no outside source):* workers and friends can edit every
   file in the game, so the only record they can't edit has to live
   outside it; append-only mirrors the T-31 audit log.
5. **A mismatched sidecar is ignored, not fatal.** It is reported in the
   result's `notes` and the asset falls back to the next source, so a model
   re-exported over a library file is judged on what it now is.
6. **Malformed models are refused, never a crash.** The reader checks the
   GLB header (magic, version 2, total length), the JSON chunk type and
   bounds, and the binary chunk bounds; `.gltf` must be JSON with
   `asset.version` 2.x.
7. **Models still get the content check.** Allowed models no longer count
   as unreadable; their embedded pictures (GLB binary chunk, `.gltf` data
   uris) go to the vision check like any picture (one shared texture is
   checked once), and their title, author and licence words to the text
   check. *Justification:* the licence says who may share a file, not what
   is in it; the mesh shape itself still can't be checked (limit).
8. **No new dependency.** The reader is about 150 lines in
   `server/safety/src/gltf-meta.ts`; the T-52 catalog's `gltf.ts` stays as
   it is (it is lenient on purpose for poly counts).

## Consequences

- Library models from the catalog publish with no manual step; class B
  ones show their credit line (the publish result's `models` and `relay`).
- An upload's bytes stay private only for good, in every game on that
  server. Another server (or a wiped ledger) loses that memory: the
  folder rule from 0052b still holds for files left in `assets/uploads/`.
- An edited upload (one byte changed) has a new hash: it is then an
  unknown model and refused, unless its own metadata claims CC0, when it
  passes as "unverified". That is the known gap of trusting file metadata;
  the result says so.
- Party worlds still refuse `.glb` files (T-26b's allowlist in
  `server/gamehost/src/godot-env.ts`); that is a separate task.
