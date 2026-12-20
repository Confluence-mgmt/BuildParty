# Asset browser ("pick a character, then change it")

UI-8 (M6 wave 2c, research AL-3 and AL-4). Friends start from free art
instead of a blank page: they browse the free library in the Party Room, pin
what they like to the Board, vote on it, and ask the Asset Scout to change
it. The Art Director's style vote shows real frames built from library packs
in Godot, at $0, with no image key.

## What it does

- **Asset library panel** on the Stage (phone first: two-up tiles, chips
  that wrap, everything at 48 px). A grid of the free library (T-52: Kenney,
  Quaternius, Poly Haven, ambientCG, CC0 first) with filter chips for kind
  (3D models, sprites, textures, sounds, fonts), style (low poly, pixel
  art...) and licence ("Free to remix only (CC0)"), plus search as you type
  (T-52's keyword search with synonyms: "enemy" finds the slime). Class C
  (private only) and refused assets never show. With no library built on the
  server the panel hides itself.
- **Detail sheet**: a big preview, pack, author, triangles, licence in plain
  words (CC0: no credit needed; CC-BY: the credit line it needs) and the
  source page.
- **Start from this** pins the asset to the Board as an `asset` card (new
  card kind) with its picture, an `asset` link (the catalog id) and the source
  link. It sits in the World frame, takes ▲ ▼ votes like any card, and UI-3's
  hidden, timed vote works over asset cards when a vote names them. Pinning
  the same asset again reuses the card.
- **Change these things** opens a task for the Asset Scout (T-53's
  specialist):
  - **Recolour**: the sheet lists the colours the asset uses (2D: main pixel
    colours; 3D: each material's base colour) with a colour picker each. The
    task names the exact swaps; the Scout runs the deterministic `recolour`
    tool (2D palette remap that keeps shading, 3D material colours).
  - **Swap**: pick another library asset of the same kind; the Scout imports
    it and puts it where the old one was, same size and collision.
  - **Redraw from a reference**: only when an image generation key exists
    (`OPENAI_API_KEY` or `FAL_KEY`). Off now: the option shows "needs an
    image key, off for now" and the server refuses it with a friendly reason.
  - Before the game is built, the change becomes an idea card linked to the
    asset (the plan reads ideas). Once there is a game it goes the call-out
    way: the friend's buddy asks to confirm, then a lane's agent (the Asset
    Scout when `BP_ROLES` is on) does it, through the gates and merge queue.
- **The first build starts from it**: when the plan is locked in, the
  build imports every pinned asset the party voted for (more up than down
  votes, not in a vote that is still open, and not the loser of a revealed
  vote; the revealed winner first, at most 4) into the game folder before the
  first task: files, `.import`, manifest line, credits
  (`seedStartFrom` in `server/app/src/library.ts`). It writes
  `.buildparty/start-from.md` and a "Start from" section in the GameSoul
  (which the workers and the judge read) naming each asset's `res://` path,
  and every buddy says "The build starts from what you picked". Version 1
  holds them (`server/app/tests/start-from.test.ts`).
- **Real style frames** (AL-4): for each of the Art Director's three style
  options, `KitbashStyleFrames` picks up to 3 library packs that fit it (the
  preset's style tags first, then any pack of the game's dimension), imports
  two assets from each into a scratch Godot project and renders a kitbash
  scene in the option's palette (3D: models on a ground plane under the
  option's light; 2D: sprites on a tiled ground strip). A keyless run gives 3
  real frames at $0. Only an option no pack fits goes to the T-25 router (a
  generated frame with a key, its placeholder without).

## How it works

- **Server** (`server/app/src/library.ts`, routes in `docs/ops/routes.md`):
  `GET /parties/:id/library` (filters, search, facets), `GET
  /parties/:id/library/item` (colours), `GET /library/preview` (public: free
  CC0 / CC-BY previews only, PNG or JPEG sniffed), `POST
  /parties/:id/library/pin` and `POST /parties/:id/library/change` (member or
  host token, 1 a second per member, 8 KB bodies). The library opens once
  from `BP_ASSET_CATALOG_DIR` (default `data/asset-catalog`); none built
  means 503 `no-library`.
- **Browse and change logic** (`server/assets/tools/browse.ts`): grid items
  without file keys, query parsing that drops bad values, `checkChange`
  (recolour colours, swap target in the free library, edit only with a key)
  and `changeTask`, the Scout's task text naming catalog ids, colours and the
  tool to call.
- **Recolour** (`server/assets/tools/recolour.ts`, tool `assets_recolour`,
  worker tool `mcp__assets__recolour`): each opaque pixel within 48 (RGB
  distance) of a "from" colour moves by the same offset to its "to" colour;
  GLB/glTF material `baseColorFactor` near a "from" colour (linear to sRGB
  compared) becomes the "to" colour, binary chunks byte for byte. The copy
  (`<name>.recolour-<8 hex>.<ext>`) gets its `.import`, a licence sidecar bound
  to its own sha256 (T-52c) and a place in the original's manifest line
  (`files`, `variants`), so the publish check and the live-world model gate
  know its licence and credit.
- **Board**: `CardKind` and `CardLinkKind` gain `asset` (additive, protocol
  stays 5). `tally({cardIds})` accepts asset cards when named; they are never
  default candidates, so the game pitch vote is unchanged.
- **Kitbash frames** (`server/assets/src/kitbash-frames.ts`,
  `kitbash.gd`): one scratch project, one sandboxed `godot --import` (T-26c
  kind `import`), one render run (kind `worker`) under a private Xvfb
  (`scripts/ci/with-display.sh`, GL Compatibility) that renders all three
  frames. `pickPacks` is pure (same catalog, same picks). The party server
  uses it whenever the library exists (`agents.ts`), with the router frames as
  the fallback.
- **Client** (`app/web/party/src/assets-browser/`): `AssetBrowser` (grid,
  chips, search, Show more), the detail `Sheet` (UI-1), `ChangeForm`, and
  `httpLibraryApi`. The mock server has the same routes over a fixed set of
  drawn assets (`app/web/mock/library.ts`).
- Decision: [0068](../decisions/0068-asset-browser-kitbash-frames.md).

## How to test it

- `cd server/assets && npm test` (browse, query parsing, change checks and
  task text, 2D remap, 3D material colours, recolour in a game passing the
  publish check, kitbash picks) and `npm run test:godot` (a keyless style
  vote renders 3 kitbash frames for 3D and for 2D in real Godot, $0, none
  generated; set `GODOT` or `BP_GODOT_TESTS=1`; `BP_KITBASH_OUT=<dir>` keeps
  the frames).
- `cd server/app && node --import tsx --test tests/library.test.ts` (routes on
  the real party server: browse, previews, pin and vote, change before and
  after a game, keyless edit refused, no library).
- `cd app/web && npx playwright test tests/e2e/ui8.spec.ts` (browse, filter,
  search, pin, hidden vote with a crowned winner, recolour idea, swap task,
  axe, 48 px, 360 px). `BP_SCREENSHOT_DIR=<dir>` writes the screenshots.
- Screenshots: `docs/screenshots/UI-8/` (390 x 844 and 1440 x 900, and
  `kitbash-style-frames.png` from the Godot test on the fixture packs).

## Limits

- The real library has not been mirrored here (this sandbox's proxy blocks
  the asset hosts, see [assets.md](assets.md)); tests use the fixture packs,
  whose models are plain cubes, so the committed frames show cubes. The same
  code renders real Kenney and Quaternius models wherever the mirror runs.
- Seeding uses the Board's votes as they stand when the plan is locked in;
  a pin added after that waits for a change request or the next game.
- Recolour moves colours by distance only (no hue masks); a texture-mapped
  3D model keeps its textures (material factor tints them).
- 2D kitbash frames lay sprites on a strip; sprite sheets show their first
  frame. 3D frames fit every model to about 1.3 units.
- The style frames need Godot and Xvfb on the server (the Docker image has
  both); without Godot the router frames are used.
- Audio and fonts browse and pin but have no change other than a swap.

## Borrowed from

- **Summer Engine asset search** (MIT, docs.summerengine.com,
  mcp-asset-search): library search before generation and the
  search/get/import tool shape; recolour joins them as a fourth tool.
- **Rosebud's asset pipeline** (lab.rosebud.ai, building-ai-asset-pipeline):
  pick from a library and tweak, generate only when nothing fits; references
  as URLs for the (keyed, off) reference edit.
- **REUSE / SPDX file-level licences** (fsfe.org): the recoloured copy gets
  its own hash-bound sidecar, as T-52c does for every import.
- **Palette swaps** (the classic pixel-art technique of replacing a sprite's
  palette entries): the 2D remap shifts every pixel near a colour by the same
  offset so shading bands survive.
- **Kitbashing** (building a scene from existing kit parts, as concept artists
  do) for the style frames, rendered with the same Godot GL Compatibility and
  Xvfb setup as CI's screenshot job (`scripts/ci/screenshot.sh`).
- Research: `docs/research/` and the project's art-and-roles research (AL-3,
  AL-4).
