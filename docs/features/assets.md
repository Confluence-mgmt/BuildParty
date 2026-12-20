# Assets

Free library first, generation second. Nobody builds art from scratch. A party's agents search a catalog of free
game assets (models, sprites, textures, sounds, fonts) from Kenney,
Quaternius, Poly Haven and ambientCG, pick one, and import it into the game
with its licence and credit tracked. Only when nothing fits does the asset
router (T-25) generate an image, and with no image key it draws a
placeholder. Everything works with no keys.

## What it does

- **Catalog** (`server/assets/catalog/`): one card per asset with id,
  source, page URL, SPDX licence, licence class, author, credit line, kind
  (`2d`, `3d`, `audio`, `font`, `texture`), tags, style tags, formats,
  preview, size (triangles, pixels, bytes) and sprite-sheet frames.
- **Licence classes** (decision 0052): A remixable (CC0, OFL fonts), B
  credit (CC-BY 3.0/4.0), C private only (Fab, Mixamo, paid, uploads), X
  refused (NC, ND, SA, GPL art, unknown, NoAI for model edits). X never
  enters the catalog.
- **Tools** (`server/assets/tools/`), plain functions plus tool specs
  (`ASSET_TOOL_SPECS`: `assets_search`, `assets_get`, `assets_import`):
  - `search(query, filters)`: keyword plus synonyms; Haiku 5.5 expands the
    query and re-ranks the top 20 when `BUILDPARTY_MODELS=live` and a key
    exist. Filters: kind, source, licence classes (default A and B), style
    tags, formats, limit.
  - `get(id)`: the full card.
  - `import(id, gameDir, game)`: copies the files into
    `assets/library/<source>/<pack>/`, writes Godot `.import` files (GLB and
    glTF scenes, OBJ meshes, PNG textures, OGG/WAV/MP3 audio, fonts), a
    `SpriteFrames` `.tres` for sprite sheets, a `library` line in
    `.buildparty/assets.json` and `.buildparty/credits.json`. Class C is
    refused unless the game is private, not remixable and not in the gallery
    (unknown = strictest).
  - `credits(gameDir)`: credits screen data from the manifest only.
- **Router fixes from Rosebud** (`server/assets/src/`): references as URLs
  (game files flattened onto white and served from `.buildparty/refs/`;
  base64 refused; OpenAI gets them on the edits endpoint as `image_url`),
  background removal by flood fill from the four corners, "No drop shadows"
  in every transparent prompt, blank answers rejected (under 0.5% visible
  pixels or one flat colour; retry, next provider, placeholder; a blank
  answer still counts against the budget, and each retry is reserved),
  unique temp files for every write. Local references need a public https
  `BP_ASSET_BASE_URL`; without one they are dropped with a note instead of
  sent to a paid call. A reference that is a symlink out of the game is
  refused. Material maps (kind `texture`) import with mipmaps, normal maps
  marked as normal maps.

Layout inside a game: `server/assets/catalog/LIBRARY.md`. Decisions:
[0025](../decisions/0025-asset-router.md) (router),
[0052](../decisions/0052-asset-licences.md) (licence classes, sources).

### Licence enforcement and bring your own (T-52b)

- **Publish:** the gallery refuses a version that holds a class C asset
  (Fab, Mixamo, paid, a friend's upload) at any visibility, a class X or
  unclassified line, a line whose licence no longer matches its class, a
  class B line with no credit, any file under `assets/uploads/`, and any
  file under `assets/library/` no manifest line covers. Each issue names the
  asset and the fix ("swap it for a free library asset, or keep the game
  private"). Decision [0052b](../decisions/0052b-licence-enforcement.md).
- **Credits page:** the game page's Credits section lists the version's
  asset credits: CC-BY lines in full (required), CC0 thanks folded, source
  rules (Poly Haven) once. The export README has the same list under
  "Asset credits". Screenshot: `docs/screenshots/T-52b/credits.png`.
- **Remix:** the remix copies the assets and their manifest lines (T-30b
  snapshot), and freezes the original's required CC-BY lines (its own plus
  what it inherited) into `remixOf.assetCredits`, so they stay on the
  remix's page and export even if the remix drops the line, and pass on to
  a remix of the remix. Class C and uploads block a remix.
- **Bring your own:** `POST /parties/:id/assets/uploads?game=<slug>&name=<file>&owned=yes`
  (member or host token, raw bytes) stores a GLB, PNG or OGG the friend
  owns under `assets/uploads/` with its `.import` file and a class C
  library line (`LicenseRef-User-Upload`, credited to the uploader). The
  answer carries the notice "this game now stays private";
  `GET .../assets/uploads?game=<slug>` returns the uploads, `privateOnly`
  and the notice. Private only is derived from the files, not a flag, so
  it can't be switched off without removing the upload.

### Asset browser and recolour (UI-8)

Friends browse, pin and change library assets from the Party Room; the
`recolour` tool (2D palette remap, 3D material colours) and the kitbash style
frames are described in [asset-browser.md](asset-browser.md).

### 3D models and hash-bound licences (T-52c)

- **Library models publish.** A GLB or glTF imported through the catalog
  passes the publish checks: the import writes a licence sidecar
  (`<file>.licence.json`: class, SPDX id, catalog id, source, source URL,
  author, credit, sha256, and each dependency's sha256), and the check
  finds the licence there. Class B models pass with their credit line,
  which the publish answer and the buddy's reply show
  ("Credit shown with the game: ...").
- **Lookup order** for every `.glb` / `.gltf` in the game: its sidecar when
  the hash matches, then a manifest line with the same sha256, then the
  file's own metadata (only CC0, shown as "unverified, from file
  metadata"; CC-BY found there must be added to the asset list with the
  credit the refusal gives), else unknown, refused with "swap it for a
  free library model, or keep the game private".
- **Uploads are refused by hash anywhere.** Each upload's sha256 goes into
  the licence ledger outside the game. A file with that hash is refused at
  publish and remix whatever it is called, wherever it sits, even with its
  manifest line deleted or a forged CC0 sidecar next to it.
- **Tampered sidecars are ignored**, reported in the result's `notes`, and
  the asset falls back to the next source. **Malformed models** (bad
  header, truncated chunk, not glTF 2.0) are refused, never a crash.
- Allowed models still get the content check: every picture a model
  carries (GLB binary chunk, `data:` uris, bufferViews of a `data:` buffer
  or of its `.bin`) goes to the vision check (a shared texture once), and
  picture files it loads by uri are checked as ordinary files; its title,
  author and licence words go to the text check. A file it loads is
  skipped only when it is a `.bin` loaded as a buffer (never as a
  picture by any model in the game, matched by file name in any case
  or spelling: `./`, `../`, `\`, percent-encoding, `+`; a malformed `%`
  escape, a `?` or `#`, or a trailing dot or space in any picture uri
  means no `.bin` in the game is skipped) and its bytes are neither a
  picture nor text; anything else a
  uri names (a script, a `.tga`, a `.res`, a KTX2 picture) is read as an
  ordinary file, so unreadable ones are still refused. Decision
  [0052c](../decisions/0052c-models-and-hash-bound-licences.md).

### 3D models in live party worlds (T-26f)

- **What goes in.** A `.glb` or `.gltf` (and the `.bin` it loads) runs in a
  party's live world when T-52c's licence report accepts that exact file
  and its class fits the world: library models (sidecar or manifest line,
  bound by sha256) everywhere; a friend's upload, Fab, Mixamo or paid
  models (class C) and "unverified, from file metadata" CC0 only in a
  private world (party worlds are members only, so they are private);
  class X, a CC-BY model missing its credit, and unknown models never.
  A renamed, moved upload with its sidecar deleted is still caught by its
  hash in the ledger. In a public world the `.bin` and picture files a
  model loads must be bound by hash too (its sidecar's dependencies, their
  own sidecar, a manifest line), so a swapped `.bin` behind a library
  `.gltf` makes it private only. Pictures a model loads get the same
  licence check as the model (an upload's texture is private only).
- **Embedded pictures stay embedded.** Before any import, each model's
  `.import` is replaced with a fixed one (pictures embedded, no material
  extraction, no script), so the world's import writes no loose PNG or
  `.tres` copies of a model's textures into the game. `.import` files with
  quoted or repeated keys or material extraction, and a project's
  `[importer_defaults]`, are refused. A model's own import options (root
  scale, LODs) are not kept.
- **Checked before Godot opens it** (`server/sandbox/src/world-models.ts`,
  called by `checkPartyProject` before every import, export and patch):
  GLB header and chunks, JSON, buffers, views and accessors inside their
  data, node tree without loops, and the limits below. A `.gltf` may load
  only `data:` uris or its own files in its own folder: `http(s)`, other
  schemes, `res://` and `../` are refused. Accessors decode to at most
  256 MB in all (data or not), sparse views and animation and skin
  references must exist.
- **Imported alone in the sandbox first.** The allowed models are imported
  in a scratch project through T-26c's launcher (kind `import`: no network,
  memory cap, timeout). An importer crash or hang is killed in there and
  the model refused; the world is not touched. Each model's bytes are
  imported once per server (cached).
- **Live patches** (T-20) take the same path: `buildPack` and `importGame`
  run both checks before Godot.
- **Refusals** name the model and the fix, in T-52c's words: "swap it for a
  free library model", "keep the game private", "this file looks damaged",
  or "swap it for a smaller model".
- **Limits** (env, defaults): `BP_MODEL_MAX_MB` 25 per model with its
  files, `BP_WORLD_MODELS_MAX_MB` 150 per world, `BP_MODEL_MAX_NODES` 5000,
  `BP_MODEL_MAX_MESHES` 5000, `BP_MODEL_MAX_VERTICES` 2,000,000 (morph
  targets count), `BP_MODEL_MAX_TEXTURE` 4096 (longest side),
  `BP_MODEL_MAX_IMAGES` 64, `BP_MODEL_MAX_MEGAPIXELS` 64 (all pictures),
  `BP_MODEL_MAX_DECODED_MB` 256 (accessors, once per use),
  `BP_MODEL_MAX_PRIMITIVES` 10,000, `BP_MODEL_MAX_ANIMATION_PARTS` 20,000,
  `BP_MODEL_IMPORT_TIMEOUT_S` 120, `BP_MODEL_IMPORT_MEMORY_MB` 1024.
- Screenshot (library fixtures imported and rendered in a world):
  `docs/screenshots/T-26f/models-in-world.png`. Decision
  [0026f](../decisions/0026f-world-models.md).

## How it works

1. `npm run catalog -- build` (in `server/assets`) reads
   `catalog/sources.json` and mirrors each source into the ObjectStore
   (`BP_ASSET_CATALOG_DIR`, default `data/asset-catalog`, git-ignored;
   T-28's `LocalObjectStore`, R2 later). Downloads go through
   `CachedFetcher`: one generic User-Agent, 250 ms between requests, cached
   by URL, sha256 pinned in the committed `server/assets/catalog/catalog.lock.json`
   (a changed file is refused; commit the lock after a real mirror). Redirects
   must stay on https; bodies are capped while streaming.
   Packs are zips (fflate, MIT); zip entries that leave the pack are refused.
2. Each pack is classified from every licence file in it (else the source's
   stated licence): one refused file, two that disagree, or one text naming
   two licence families refuses the whole pack. It is split into assets
   (same model in GLB and OBJ = one card; same name in two real folders =
   two cards;
   glTF `.bin` and textures go with their model, previews are not assets),
   and stored. Refused packs are listed with the reason in the index.
3. `catalog/index.json` in the store holds every card. `Catalog.open(store)`
   loads it; `openAssetTools()` gives the tool object.
4. `npm run catalog -- search "wooden crate" --kind 3d` and `-- stats` for a
   quick look.
5. T-52c publish licence check (`server/safety/src/licence.ts`,
   `licenceReport`): hashes every file; refuses ledger hits
   (`server/safety/src/ledger.ts`, `BP_LICENCE_LEDGER`, default
   `data/licence-ledger.jsonl`, a temp file per process under `node --test`)
   and upload-line hashes; validates sidecars (`server/assets/catalog/sidecar.ts`)
   against their file's hash; reads each model with
   `server/safety/src/gltf-meta.ts` (GLB header and chunks, `.gltf` JSON,
   `asset.copyright`, `asset.generator`, `asset.extras`, KHR_xmp_json_ld)
   and resolves its licence in the order above. The ledger lookup runs on
   every file, `.import`, `.licence.json` and `.buildparty/` names
   included. PublishChecks passes the allowed models (and a `.gltf`'s
   buffer files) to the content check, which reads their pictures
   (`modelImages`) instead of refusing them. End-to-end tests that upload
   in one process and publish in another must set `BP_LICENCE_LEDGER`.

## How to test it

- `make assets-test` (in `make test`, so in `ci`, all dry, $0):
  - `server/assets/catalog/tests/`: licence table; fixture packs for the 4
    CC0 sources are indexed through the real adapters (a fixture network
    answers the real URLs); NC, SA and no-licence packs refused; CC-BY gets
    class B and a credit line; User-Agent on every request; cache and pin;
    changed file refused; zip escape refused.
  - `server/assets/tools/tests/`: search relevance and filters, mocked Haiku
    expand and re-rank, fallback when it fails, Messages API call shape,
    import of GLB, glTF with `.bin`, PNG sheet, OGG, WAV, OBJ; manifest
    credit; credits data; class C refused for gallery, public, link and
    remixable games.
  - `server/assets/tests/rosebud-fixes.test.ts`: one test per router fix.
  - `server/assets/tools/tests/godot/`: real `godot --import` of an imported
    GLB, glTF, PNG sheet (4-frame SpriteFrames), OGG and WAV in a copy of
    `games/smoke`, then each loads as the right type.
- T-52b (all dry): `server/safety/tests/licence.test.ts` (class C refused
  with a friendly reason and no model call, Fab/Mixamo/paid by licence even
  when the class was edited, class X, mismatched class, unlisted library
  file, missing credit, unreadable manifest);
  `server/assets/uploads/tests/` (GLB, PNG, OGG stored as class C with
  `.import`, then the licence check refuses; type from bytes; size, owned,
  name, per-game caps; no overwrite); `server/remix/tests/asset-credits.test.ts`
  (CC-BY credits carry into a remix, survive a dropped line, reach a remix
  of the remix and the export README; uploads block a remix);
  `server/app/tests/assets-uploads.test.ts` (real server: upload, then the
  gallery refuses that version even with pass-all checks; a CC-BY version
  publishes with its credit on the page; auth, game ownership, per-member
  limit, 413 from the T-41 guard); web unit test for the Credits section.
- T-52c (all dry): `server/assets/tools/tests/library-publish.test.ts`
  (CC0 Kenney GLB and Quaternius glTF imported through the fixture catalog
  pass publish from their sidecars; a CC-BY GLB passes with its credit
  line on the credits list; an upload moved, renamed, line deleted and
  given a forged sidecar is refused by hash; a tampered sidecar falls back
  to the manifest line, then to unknown) and `server/safety/tests/models.test.ts`
  (reader fields incl. XMP; unknown GLB refused with the fix; embedded CC0
  passes as unverified; NC, Mixamo, CC-BY-without-credit in metadata; ten
  malformed GLBs refused without a throw; embedded pictures checked once;
  ledger by hash for any file type, X over C, torn lines; sidecar rules;
  `.gltf` with its `.bin`).
- T-26f, in `make sandbox-test` and `make livereload-test` (dry, $0):
  `server/sandbox/tests/world-models.test.ts` (CC0 library GLB and glTF
  with `.bin` allowed; bad magic, chunk past the end, broken JSON, 100k
  nodes, accessor past its buffer, looping node tree refused and Godot never
  started; vertex, node, picture and size limits; laundered upload refused
  in a public world, allowed in a private one; unknown, NC, unverified and
  orphan `.bin`; http, `//`, `res://`, `../` and escaped `../` uris;
  Godot's own scene `.import` allowed, ones naming code refused),
  `server/sandbox/tests/godot/world-models.test.ts` (real Godot: import in
  the sandbox, Godot's `.import` passes the check, a world instantiates the
  barrel; a crashing and a hanging importer are stopped in the sandbox
  while another world keeps ticking), `server/livereload/tests/models.test.ts`
  (live patch and base build refuse before Godot) and
  `server/livereload/tests/godot/models.test.ts` (a patch adding a CC0
  model packs its imported scene).
- Fixture packs: `server/assets/catalog/fixtures/` (made by
  `fixtures/make.ts`, tiny, CC0, ours).

## Limits

- The real mirror has not run yet: this sandbox's network allows none of
  the four sites, and `ci` stays dry. It runs wherever those hosts are
  reachable (a dev machine, the hosted server); nothing needs Mike.
- Quaternius packs link to external download buttons; a pack with no zip
  link on its page needs a checked `download` URL in `sources.json`.
- Poly Haven HDRIs and ambientCG non-material types are skipped for now.
- Search is keyword plus Haiku, no embeddings: fine for thousands of cards.
- The asset browser in the Party Room (with an upload button) is UI-8;
  until then uploads are API only, and the notice shows in the API answer
  and as the publish refusal. Worker registration of the tools is T-54b / T-53.
- Uploads are written straight into the party's game folder (not through
  the merge queue) and the manifest write is read-modify-write, like the
  router's `recordAsset`: two writes at the same moment can drop a line.
  The licence check still refuses the file itself (`assets/uploads/` is
  class C listed or not, even under a relabelled line), and the per-game
  caps and `privateOnly` count the files on disk.
- T-52c fixed the blanket `.glb` block and the moved-upload gap: models
  get a licence by sidecar, manifest hash or file metadata, and uploads are
  refused by sha256 anywhere (ledger). Left: sidecars and manifest lines
  are game files a worker can write, so they are trusted as written; they
  are not yet checked against the catalog index's sha256 pins (needs the
  catalog wired into the server). A one-byte-edited upload has a new hash:
  it is refused as unknown unless its own metadata claims CC0, when it
  passes marked "unverified". The ledger is per server (a wiped or new
  ledger forgets old uploads; the `assets/uploads/` folder rule still
  holds). The mesh itself can't be content-checked, only its pictures and
  words, and a mesh `.bin` is bytes a script could decode at runtime. Kit
  models are skipped by hash, so pictures a kit `.gltf` keeps in an
  external `.bin` would not be re-read (no kit holds a `.gltf` or `.glb`
  today; add `modelImages` for kit models before one does).
  Pictures in formats the vision check can't read (KTX2/Basis textures,
  embedded or as files) are refused as unreadable, as is a picture the
  model points at that can't be found. FBX, OBJ, DAE and
  BLEND stay refused as unreadable.
- Live worlds (T-26f): the publish check still lets "unverified" CC0
  models into the gallery; only live worlds treat them as private only.
  The merge queue's script-parse gate imports a copy without the separate
  model import check (still sandboxed, still behind the licence gate and
  pre-check). No compose-stack (image job) test with a model yet. Limits
  are guesses for PC/Steam games, looser than Roblox's.
- "Unverified" and credit lines show in the publish answer and the buddy's
  reply, not yet on the publish page (UI-8).
- A game made "from a version" (`fromTag`) of a remix gets no `remixOf`,
  so the remix's frozen CC-BY lines do not carry into that copy; its own
  manifest lines still do.
- Uploads accept Ogg Vorbis only (Godot's Ogg importer), not Opus.
- Upload size caps are guesses: GLB 20 MB, PNG 8 MB, OGG 10 MB, 40 files
  and 100 MB per game, one upload per 5 s per member (burst 4).

## Borrowed from

- Summer Engine's agent asset tools (`summer_assets_search`, `assets_get`,
  `import_asset`; docs.summerengine.com/ai-tools/mcp-asset-search): the
  search, get, import tool shape and a `license` field per asset.
- Rosebud's asset pipeline write-up
  (lab.rosebud.ai/engineering/building-ai-asset-pipeline): the six router
  fixes (URL references, flatten to white, corner flood fill, no drop
  shadows, blank rejection, unique temp files).
- SceneAgent (arXiv 2611.17821): agents retrieve from an offline-indexed
  catalog and inspect before placing, instead of generating.
- Creative Commons "TASL" attribution practice (title, author, source,
  licence) for credit lines.
- Poly Haven public API docs (polyhaven.com/our-api) and ambientCG API v3
  docs (docs.ambientcg.com/api/v3) for request shapes and terms.
- T-52b: Fab's Standard licence (no redistribution of raw files, see
  0052) for why class C never leaves the party; the SPDX `LicenseRef-*`
  convention for non-SPDX licences; Creative Commons 4.0 section 3(a)
  (attribution must be kept in adaptations) for freezing CC-BY credits into
  remixes; T-31's fail-closed check pattern (unreadable manifest blocks).
- fflate (MIT) for zips; T-28's ObjectStore; T-25's texture `.import` writer.
- T-52c: the glTF 2.0 specification (Khronos; `asset.copyright`,
  `asset.generator`, `extras`, the GLB 12-byte header and JSON/BIN chunks);
  the Khronos KHR_xmp_json_ld extension (XMP packets, `dc:rights`,
  `dc:creator`, `xmpRights:UsageTerms`); the Sketchfab glTF export
  convention (`asset.extras` author, license, source, title) and Poly
  Haven's licence metadata (CC0 for every asset, authors per asset, from
  its public API) for what embedded and catalog licences look like;
  hash-pinned licence records as in SPDX file-level `FileChecksum` +
  `LicenseConcluded` and REUSE (reuse.software, fsfe.org) `<file>.license`
  sidecar files, which `<file>.licence.json` follows with a sha256 added.
- T-26f: the Khronos glTF-Validator (github.com/KhronosGroup/glTF-Validator)
  for checking a file's structure (buffer, view and accessor bounds, node
  hierarchy, uris) before any loader touches it, and its limits on what a
  file may hold; Roblox's mesh import specifications
  (create.roblox.com/docs/art/modeling/specifications, 20,000 triangles per
  mesh) and Sketchfab's upload guidelines (help.sketchfab.com, file size and
  texture resolution) as the reference for per-model caps (ours are looser:
  PC games); Chromium's "Rule of 2" (docs/security/rule-of-2.md): untrusted
  input in an unsafe parser runs only in a sandboxed utility process, which
  is why Godot's importer only ever runs in T-26c's launcher
  (`runGodot("import")`), the same launcher every world run uses.
