# T-26f: let licensed 3D models run in live worlds, safely (HIGH security, small)

- Wave: M3 4k · Depends on: T-26c (PR 84/87), T-52c (PR 94) · UI-8 waits on it

- Allowed protected paths: none

- Source: T-52c follow-up (party worlds refuse .glb outright).

## Problem

Live party worlds refuse every .glb file, because ALLOWED_EXT in server/gamehost/src/godot-env.ts (T-26b) doesn't list 3D formats. So free library models pass the T-52c publish check but can't run in a live world, which breaks library-first art and would block UI-8. Opening the allowlist blindly isn't safe either:

- GLB and glTF files are parsed by Godot's importer, which is a big attack surface for a malformed file;

- a laundered class C or class X file could get into a public world.

## Files you own

- the ALLOWED_EXT logic in server/gamehost/src/godot-env.ts, plus one call into the licence report

- one new `import` usage of sandbox.runGodot for model import. Call T-26c's launcher; don't change its internals. If it needs one new option (for example a node-count limit passed to the import script), add only that and tell the T-26c thread.

- a tiny GDScript or headless import check script, plus its tests

- docs/features/assets.md (the live-world section), docs/decisions/0026f-world-models.md, docs/progress/T-26f.md

Stay off:

- the T-52c licence check internals (call its report API);

- the T-34 engine adapters;

- T-47's wiring;

- the UI.

## Do

1. **Conditional allow.** Allow .glb, .gltf and .bin into a party world only when the T-52c licence report accepts that exact file, by sidecar or catalog hash, and its class is allowed for the world's visibility. Class C is allowed only in private worlds. "Unverified from metadata" is allowed only in private worlds. Unknown files and class X are refused. A .gltf with external .bin or image URIs may reference only files in the same accepted set. Data URIs count toward the size cap, and http(s) URIs are refused.
2. **Sandboxed import.** Godot's GLB/glTF import runs only through sandbox.runGodot (kind import), with no network and with these limits:
   - file size: 25 MB per model and 150 MB per world (put them in config);
   - node count: 5,000;
   - mesh, vertex and texture size limits: up to 4096x4096 textures and 2M vertices per model;
   - a wall-clock timeout and the T-26c memory cap.
   Before calling Godot, a pre-check reads the GLB header and JSON (reuse T-52c's reader) and refuses anything over the limits, so Godot never sees an oversized or malformed file. Only the imported resources (.scn/.res) produced in the sandbox are copied into the world.
3. **Friendly errors.** Each refusal names the model and the fix, in the same wording style as T-52c: "swap for a library model", "keep the game private", or "this file looks damaged".
4. **Hot reload.** Models added through a live patch (T-20) go through the same allow and import path before the .pck patch is built.

## Tests

- A CC0 library .glb from the T-52 catalog loads in a running world (real Godot, compose stack), and a player sees it.

- A malformed GLB is refused by the pre-check and never reaches Godot: a bad magic number, a chunk length past the end of the file, JSON that isn't JSON, or 100k nodes.

- A file that passes the pre-check but crashes the importer is killed inside the sandbox, with the world unaffected.

- A laundered model is refused for a public world: a class C upload that has been renamed, moved and had its sidecar deleted.

- A .gltf pointing to an http URI, or to ../ outside its set, is refused.

- A model in a live patch follows the same rules.

## Borrowed-method rule

Cite these in docs/features/assets.md under "Borrowed from":

- the Khronos glTF-Validator limits, and its approach of checking files before loading them;

- Roblox and Sketchfab upload limits for triangles, nodes and textures, as the reference for the numbers;

- Chromium's practice of parsing untrusted media in a sandboxed utility process;

- T-26c's own launcher.

Any mechanism with no cited source needs a one-line justification in the decision doc. The reviewer fails the PR if a mechanism has neither.

## Done when

- `ci` and the `docs` job are green.

- The docs page and decision doc are written.

- docs/progress/T-26f.md marks T-26f done. Run `make docs-fix` before pushing.
