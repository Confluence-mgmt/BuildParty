# Steam and desktop builds

## What it does

A Godot game made in BuildParty can be built for the desktop: Windows,
Linux and macOS (unsigned). Players get the builds from the game's gallery
page ("Desktop download"), the party gets them with its own tokens, and the
same builds are laid out for Steam's SteamPipe uploader. Nothing goes to
Steam until Mike has a Steamworks app, depots and a builder account: until
then every Steam step is a dry run and the upload step says SKIP.

## How it works

- **Export** (`server/engines/godot/export-desktop/`): the Godot adapter's
  `export(gameDir, "desktop", out)` (or `desktop()` with options) copies
  the game, refuses editor plugins, `@tool` scripts and native code (T-26b),
  leaves out `.godot/` (Godot re-imports from source: a world can write
  that cache) and refuses any symlink, replaces `export_presets.cfg` with
  the server's presets (`presets.ts`),
  runs Godot once per platform in the same isolation as the Web export
  (`run.ts`) and swaps the result into `out` only when every platform
  built:
  - `out/windows/<slug>.exe`, `out/linux/<slug>.x86_64` (x86_64, pack
    embedded), `out/macos/<slug>.app` (universal, ad-hoc signature only, not
    notarized), each with `GODOT-LICENSE.txt`;
  - `out/<slug>-<platform>.zip` (exec bits kept, `zip.ts`);
  - `out/desktop.json`: title, version, Godot version, files with sizes and
    SHA-256, `signed: false`.
  CLI: `node --import tsx godot/export-desktop/cli.ts <game> <out>` in
  `server/engines` (`--title <name>` to name the game).
  - **The game's name** (T-46): the builds, `desktop.json` and the
    SteamPipe `Desc` carry the game's own name: the `title` option, else the
    first top-level heading (`# Title`) of the game's GameSoul.md (`.buildparty/` in a party
    game, `recipe/` in a project export; a regular file, never a link), else
    project.godot's `config/name`. A party game's project.godot keeps its
    kit's name ("BuildParty kit: platformer"), so the export's copy gets the
    game's name written into `config/name` (window title).
- **SteamPipe layout** (`tools/steam/steampipe.mjs layout --builds <out>
  --out <dir>`): `content/<platform>/`, `scripts/app_build.vdf`,
  `scripts/depot_build_<platform>.vdf`, `output/`, `layout.json`. Dry by
  default (Preview on, placeholder ids 1000 to 1003); `--real` uses
  `STEAM_APP_ID` and `STEAM_DEPOT_WINDOWS|LINUX|MACOS`.
- **Upload** (`tools/steam/upload.sh <out> [--preview] [--set-live beta]`):
  runs `steamcmd +login <builder> +run_app_build` only when the app id,
  the three depot ids, `STEAM_BUILDER_USER` and `STEAM_CONFIG_VDF` (base64
  of the builder's `config.vdf` login token) all exist; otherwise SKIP,
  exit 0. Details in [tools/steam/README.md](../../tools/steam/README.md).
- **Downloads** (`server/app/src/desktop.ts`): `GET
  /games/:id/desktop/:platform?version=<tag>` with the same access as the
  project download (party tokens, or the gallery's public/link rule).
  A version is built from its commit's tracked files only (a world runs
  from the same checkout and could add files) once per commit into `<data>/desktop-builds/<id>/<commit>/`
  (zips only), one build per server, the 12 most recently downloaded builds
  kept (older ones removed); 202 while building, `?prepare=1` for the state only,
  409 after a failed build (retried after 10 minutes). The gallery page
  (`DesktopDownloads.tsx`) asks the server to get ready, shows "Building…",
  then downloads. On when `GODOT` and the desktop templates are installed;
  `BP_DESKTOP_BUILDS=off` turns it off.
- **GodotSteam** (Steamworks API in the game): off by default, behind
  `BP_GODOTSTEAM=1` with the server's vetted copy in `BP_GODOTSTEAM_DIR`.
  GodotSteam's GDExtension uses the stock export templates: no custom
  engine build ([decision 0045](../decisions/0045-steam-desktop-exports.md)).

## How to test it

- `make steam-test` (in `make test`): layout dry and real, VDF escaping,
  no credential ever written, `upload.sh` skipping and running a fake
  `steamcmd` with the login token in a private home.
- `cd server/engines && npm test`: presets, zip writer, exporter refusals.
- `make desktop-test` (the `desktop-export` CI job, in `make check`): real
  exports of games/smoke and the platformer kit on the pinned Godot with the
  desktop templates, the Linux build headless for 5 s, a frame from the
  exported Linux build (`build/ci/platformer/desktop.png`, printed as base64
  in the job log), the dry SteamPipe layout, the upload skip.
- `server/app/tests/desktop.test.ts` (route), `gallery.test.ts` (links and
  access), `app/web/tests/unit/desktop-downloads.test.tsx` (button flow).

## Limits

- macOS builds are not signed or notarized: players right-click, Open the
  first time. Needs an Apple developer account (docs/launch.md).
- Windows builds are unsigned (SmartScreen warns) and keep Godot's icon and
  file details (no rcedit on the server).
- No upload until Mike's Steamworks app, depots and builder account exist;
  a real upload will be a manual workflow, never part of `ci`.
- Party-written export filters do not apply to desktop builds.
- Each kept build is about 0.3 GB of zips; the cap is a count (12), not
  bytes. The copy is async, but T-26b's project check walks the game on the
  server's thread (milliseconds for a party game).
- The build-start limit (4 a minute) is per party for the party and per
  address for gallery visitors.
- The production Docker image does not have the desktop templates yet
  (~300 MB), so hosted desktop downloads stay off until a deploy task adds
  them (`install-godot.sh --desktop-templates`).
- Until T-26c merges, desktop exports use the same namespace isolation as
  the Web export on main, not the T-26c jail.

## Borrowed from

- Valve's SteamPipe docs (partner.steamgames.com/doc/sdk/uploading): the
  `app_build` / `depot_build` VDF format, Preview builds, `SetLive`, the
  saved login token for build machines.
- game-ci/steam-deploy (MIT): `config.vdf` login token in a secret, a
  builder account with only build rights, one depot per platform.
- GodotSteam (MIT, codeberg.org/godotsteam): the GDExtension packaging
  that needs no custom engine (off behind a flag).
- Godot's own export docs: embedded `.pck`, macOS ad-hoc signing and
  ETC2/ASTC for universal builds.
- T-26d's server-owned Web preset (this repo): the same "replace the
  party's preset" rule for desktop.
