# T-52c: library models pass the publish licence check

- Milestone: M7 (Mike's Dec 17 directives) · Wave: alongside T-47, T-51c, UI wave
- Allowed protected paths: none
- Brief: build-process/m7/T-52c.md (orchestrator), research: research/art-and-roles.md AL-6 and AL-7
- Unblocks: UI-8 (asset browser)

## Goal

PR 85's publish checks can't read `.glb` or `.gltf` files, so every 3D model
is refused, including the CC0 library models the T-52 catalog imports. Make
library models publishable while keeping the opposite risk closed: a class C
upload or a class X asset that is moved, renamed, or loses its licence line
is still caught, by its sha256.

## Files owned

- `server/safety/src/licence.ts` (the licence check), a new glTF/GLB metadata
  reader and licence ledger in `server/safety/src/`
- the content check's model handling in `server/safety/src/extract.ts` and
  `checks.ts` (only to stop the blanket `.glb`/`.gltf` block)
- the catalog licence sidecar format (`<file>.licence.json`, written by
  `server/assets/tools/import.ts`, additive)
- one call in `server/assets/uploads/index.ts` (record the upload's sha256)
- tests, `docs/features/assets.md` (licence section), decision 0052c,
  `docs/progress/T-52c.md`, the follow-up in `docs/progress/T-52b.md`

Stay off: the upload route, remix credit code, UI.

## Do

1. Read glTF and GLB metadata: GLB 12-byte header then the JSON chunk;
   `.gltf` JSON. `asset.copyright`, `asset.generator`, `asset.extras` (title,
   author, license, source), the KHR_xmp_json_ld packet (dc:rights,
   xmpRights). No heavy dependency.
2. The sidecar is the source of truth. Lookup order: sidecar with matching
   hash, then a manifest line matched by hash, then embedded metadata (CC0,
   or CC-BY with a named author, flagged "unverified, from file metadata"),
   else unknown = class X with a friendly fix.
3. The hash binds the licence to the file: uploads are recorded by sha256; a
   file whose hash matches a class C or X record is refused wherever it is
   and whatever it is called. A sidecar whose hash doesn't match is ignored,
   and that is reported.
4. Friendly results: library models pass, class B models add their credit
   line, each refusal names the asset and the fix.
5. Remove the blanket block on unreadable `.glb` files; close the follow-up
   in docs/progress/T-52b.md.

## Acceptance checks (tests, all dry)

- A CC0 Kenney or Quaternius model imported through the T-52 catalog passes
  publish. A CC-BY model passes with its credit line.
- A class C upload that has been moved, renamed and had its sidecar or
  manifest line deleted is still refused, by hash.
- A tampered sidecar (wrong hash) is ignored, and the asset falls back to the
  next source.
- A GLB with no metadata and no record is refused as unknown, with the fix.
- A GLB whose embedded copyright says CC0, with no record, passes as
  "unverified" and is shown as such.
- A malformed GLB (bad header, truncated chunk) is refused without crashing.

## Out of scope

- Party worlds refuse `.glb` files outright (T-26b allowlist in
  `server/gamehost/src/godot-env.ts`): a separate task.
- Showing "unverified" and credit lines in the publish UI (UI-8).
