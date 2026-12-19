# 0026f: licensed 3D models run in live party worlds, checked before Godot sees them

- Status: accepted (T-26f, Dec 18 2026) · Depends on: 0026b (allowlist), 0026c (launcher), 0052c (licence report)
- Unblocks: UI-8 (asset browser)

## Context

T-26b's allowlist (`ALLOWED_EXT`, now in `server/sandbox/src/godot-env.ts`)
refused every `.glb`, `.gltf` and `.bin`, so library models passed T-52c's
publish check but could not run in a live world. Opening the allowlist
blindly is not safe: Godot's glTF importer parses worker-written bytes in
an editor run, and a renamed class C upload could reach a world.

## Decision

1. **Licence gate in the party-game check.** `checkPartyProject` (which
   every import, export, patch and merge-gate run already calls) lets a
   model in only when T-52c's `licenceReport` accepts that exact file
   (sidecar or manifest line bound by sha256, or a kit file by hash) and its
   class fits the world. Class C (uploads, Fab, Mixamo, paid) and
   "unverified, from file metadata" only in a private world; class X,
   missing credit and unknown never. A `.bin` goes in only as a part of an
   allowed model, and in a public world each `.bin` and picture a model
   loads must be bound by hash too (listed with its sha256 in the model's
   sidecar `dependencies`, its own sidecar, a class A or B manifest line, or
   a kit file); otherwise the model counts as unverified. Pictures it loads
   go through the licence report like its `.bin` (ledger, upload lines,
   `assets/uploads/`). Party worlds are members-only (T-32a tickets), so the
   default is `world: "private"`; a caller serving non-members passes
   `"public"`.
2. **Pre-check before Godot** (`precheckModel`, glTF-Validator style),
   reusing T-52c's `readModel` for the header, chunks and JSON: 25 MB per
   model with its files, 150 MB per world, 5,000 nodes, 5,000 meshes,
   2,000,000 vertices (morph targets included), 64 pictures of at most
   4096x4096 and 64 megapixels in all (PNG, JPEG or WebP only), 256 MB of
   decoded accessor data (count x element size, counted once per use by a
   primitive, morph target, animation sampler or skin, as Godot decodes
   it), 10,000 primitives, 20,000 animation samplers plus channels, every buffer,
   buffer view, accessor and sparse index/value view inside its data,
   animation and skin references valid, a node tree with no loops. Uris: `data:` (inside the file, so inside its size)
   or a relative file in the model's own folder (or below) that the game holds;
   `http(s)`, any other scheme, `//`, `res://`, `..`, `\`, `?`, `#` refused.
   All limits are env settings (`BP_MODEL_*`, see the feature page).
3. **A sandboxed import of the models alone** (`importCheckModels`): the
   allowed models are copied into a scratch project and imported through
   `runGodot("import")` (no network, T-26c's 1 GB memory cap, a 120 s
   timeout), with the game's own `.import` for it, so the options match the
   world's import. A crash, a hang or a missing imported scene refuses the
   model ("this file looks damaged") before the world's own import, and the
   folder is checked again right before that import. A project may not
   set `[importer_defaults]` (import options for files with no `.import`). Results are
   cached by the bytes, so each model is imported once per server.
4. **One path for base builds and live patches.** `pack.ts`'s `run()`
   (behind `importGame` and `buildPack`) runs both checks before Godot, so
   a model added by a live patch (T-20) takes the same path as a restart.
5. **`.import` files.** Godot's own scene `.import` has
   `import_script/path=""` and `nodes/root_script=null`, which the old rule
   (any mention of "script") refused. Only those two empty forms are
   allowed now; non-empty `_subresources` (per-mesh "save to file" paths),
   material extraction, quoted keys and keys written twice (Godot's
   reader takes both; it never writes them) are refused. Before any import
   of a party game, every model's `.import` is replaced whole with
   `MODEL_IMPORT` (pictures embedded, `gltf/embedded_image_handling=3`;
   `materials/extract=0`; no script; no subresource options): Godot's
   defaults write each embedded picture next to the model as a loose PNG
   and can extract materials (pictures inside) as `.tres`, copies of a
   licensed, maybe private-only texture that no licence record knows. It is
   replaced, not patched, because the config reader accepts quoted,
   repeated and misplaced keys. Game import options for models (root
   scale, LODs) are therefore not kept. Config keys split over several
   lines are refused in `.import` files and project.godot (Godot's reader
   joins them; Godot never writes them), and project.godot may not set
   `use_hidden_project_data_directory` (it moves the data folder, with
   `extension_list.cfg`, out of `.godot/`).

## Why, where nothing is borrowed

- The licence report is loaded by a computed `import()` path: the
  launcher's packages (gamehost, livereload, engines) would otherwise
  type-check the safety package's model client and its SDKs. Same code at
  run time; the shapes used are typed locally.
- `server/safety/src/ledger.ts` lost one TypeScript parameter property (a
  plain field now) so the launcher can load it under node's strip-only mode.
- "Only the imported resources reach the world": the world server (kind
  `server`) loads `.godot/imported/*.scn`, written by sandboxed import runs;
  it never parses a `.glb` itself.

## Not covered

- Gallery web builds of published versions: publish (T-52c) still accepts
  "unverified" CC0 models for the gallery; making that private-only is a
  publish-policy change for T-52c's check.
- The merge queue's script-parse gate (engine adapter) runs Godot's import
  on a copy without the separate model import check (it is still in the
  sandbox and behind the licence gate and pre-check).
- The compose-stack test (image job) has no model case yet; the real-Godot
  tests run the same launcher in a user namespace.
