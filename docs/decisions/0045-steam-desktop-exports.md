# 0045: desktop exports and the SteamPipe layout (T-45)

Status: accepted (T-45, M5 wave 3). Mike's stance (Dec 17): Steam first,
plus Roblox. Nothing is uploaded to Steam until Mike has a Steamworks app,
depots and a builder account (docs/launch.md "Needs Mike").

## Choices

- **Server-owned presets.** A desktop export never reads the party's
  `export_presets.cfg`: the scratch copy's file is replaced with the
  server's (`server/engines/godot/export-desktop/presets.ts`), exactly like
  the Web export since T-26d. Stock pinned templates only (no
  `custom_template`, which Godot unzips with no `..` check), fixed exclude
  filters (`.buildparty/`, test addons, `tests/`, `build/`). Party filters
  are not carried over for desktop (the Web preset keeps them).
- **Platforms.** Windows x86_64 and Linux x86_64 with the `.pck` embedded
  in the executable (one file per game, which Steam's depots and a zip both
  like). macOS is a universal `.app` with Godot's built-in ad-hoc signature
  only: an arm64 Mac refuses a binary with no signature at all, and real
  signing plus notarization need an Apple developer account. It is
  labelled "macOS (unsigned)" everywhere a person sees it. A universal
  macOS export needs ETC2/ASTC textures, so the scratch copy's
  `project.godot` gets `import_etc2_astc=true` (the game's own file is
  untouched). Windows: no code signing, no rcedit resource edits (no
  Windows tools on the server), no console wrapper.
- **Same sandbox as the Web export.** The copy leaves out `.godot/` (a
  running world can write that import cache, so a cached file could be a
  link to a server file or bytes not made from the game's sources) and
  refuses any symlink; it is checked by T-26b's
  `checkPartyProject` (no editor plugins, `@tool` scripts or native code)
  before Godot opens it; Godot runs with `godotEnv` (no server secrets),
  in its own user and PID namespace with capabilities dropped, under
  `prlimit`, its process group killed on timeout (`run.ts`). When T-26c's
  `runGodot` lands on main, `run.ts` switches to it like `webexport.ts`.
- **Output.** `out/<platform>/` (ready for a SteamPipe depot), one
  `<slug>-<platform>.zip` per platform (our own zip writer: Node has none,
  and the exec bits must survive), `desktop.json` with sizes and SHA-256,
  and `GODOT-LICENSE.txt` next to every build (MIT notice).
- **SteamPipe.** `tools/steam/steampipe.mjs` writes ContentBuilder's
  layout: `content/<platform>/`, `scripts/app_build.vdf` and one
  `depot_build_<platform>.vdf` per platform (`LocalPath "*"`, `DepotPath
  "."`, recursive, `*.pdb` excluded), `Desc` = title, version, "BuildParty".
  Dry is the default: `Preview "1"` and placeholder ids (app 1000, depots
  1001 to 1003). `--real` needs every id and turns Preview off; `SetLive`
  takes a beta branch only (Valve forbids setting `default` from a build).
- **Upload.** `tools/steam/upload.sh` runs `steamcmd +login <user>
  +run_app_build` only when `STEAM_APP_ID`, the three depot ids,
  `STEAM_BUILDER_USER` and `STEAM_CONFIG_VDF` all exist, else prints SKIP
  and exits 0. Login uses Steam's saved login token (`config.vdf` after one
  interactive Steam Guard login, base64 in a secret), written to a private
  temporary home for the run and deleted after; never a password. `ci`
  never gets Steam secrets (a test checks `ci.yml`), so a pull request can
  never upload. A real upload will be a manual workflow in a later task.
- **GodotSteam.** The GodotSteam GDExtension (MIT, Godot 4.4 and later,
  4.24 at the time of writing, moved from GitHub to Codeberg in Oct 2026)
  works with the stock export templates; it needs no custom engine build
  (only the older "module" flavour does). It ships native libraries, which
  T-26b refuses in party games, so it sits behind `BP_GODOTSTEAM=1`, off by
  default: when on, the server copies its own vetted copy from
  `BP_GODOTSTEAM_DIR` into the export after the party check. Pinning and
  vetting a copy, and the game-side API (achievements, overlay), is a later
  task once Mike has an app id.
- **Downloads.** `GET /games/:id/desktop/:platform?version=` (party, or the
  gallery's public/link rule, exactly like the project download) builds a
  saved version once per commit, one build per server, 202 while building;
  the gallery page shows "Desktop download" for Godot games. The party
  server turns this on only when `GODOT` and the desktop templates exist
  (`BP_DESKTOP_BUILDS=off` turns it off).
- **CI.** Job `desktop-export` (in `ci`): real exports of games/smoke
  (engine test) and the platformer kit (`scripts/ci/export-desktop.sh`):
  executables exist, the Linux build runs headless for 150 frames at 30 fps
  with no errors, a frame from the exported build is printed as base64, the
  dry SteamPipe layout is generated and `upload.sh` skips. Desktop
  templates come from the same pinned `.tpz` (SHA-256 checked), cached
  under their own key.

## Not chosen

- Party-written desktop presets or filters: every option that matters
  (templates, signing, paths) is a server decision.
- `steamcmd` in CI or the Docker image: no account yet; Valve's SDK terms
  apply to the publisher's own machine.
- Exporting from main's workspace: desktop builds are of saved versions
  (tags), so a download matches what was published.
