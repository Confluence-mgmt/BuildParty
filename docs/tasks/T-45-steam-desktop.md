# T-45: Steam-ready desktop exports (upload off until Mike's keys)

- Wave: 3 (M5) · Depends on: T-34, T-35 · Milestone: M5
- Allowed protected paths: .github/workflows/

## Goal

A Godot game made in BuildParty can be built for desktop (Windows, Linux,
macOS) by the server, downloaded from the gallery, and laid out for Steam's
SteamPipe uploader. Nothing is uploaded to Steam until Mike has a Steamworks
app, depots and a builder account; until then every Steam step is a dry run.

## Files

- `server/engines/godot/export-desktop/` (new): server-owned desktop presets,
  the desktop exporter (a copy of the game, sandboxed like the web export),
  per-platform folders and zips with a manifest, the zip writer, a CLI.
- `server/engines/godot/adapter.ts`: `export(gameDir, "desktop", out)`.
- `tools/steam/`: SteamPipe layout generator (depot folders, `app_build` and
  `depot_build` VDF files from the game's metadata), `upload.sh` (runs
  `steamcmd` only when the Steam variables exist, else skips), tests.
- `server/app/src/desktop.ts`: the desktop download route; the gallery page's
  "Desktop download" links (`server/gallery`, `app/web` game page).
- `scripts/ci/install-godot.sh` (`--desktop-templates`),
  `scripts/ci/export-desktop.sh`, the `desktop-export` job in
  `.github/workflows/ci.yml`.
- Docs: `docs/features/steam.md`, decision 0045, `docs/launch.md` "Needs Mike"
  rows, `docs/progress/T-45.md`.

## Acceptance checks (each becomes a test or CI step, written first)

1. The server's desktop presets are the only ones Godot sees: a party's
   `export_presets.cfg` (custom templates, any path) is replaced in the
   scratch copy; `.buildparty/` and test addons are excluded; Windows and
   Linux are x86_64 with the pack embedded; macOS is universal, ad-hoc
   signed only, not notarized, and labelled unsigned (unit tests).
2. `GodotAdapter.export(game, "desktop", out)` leaves `out/<platform>/` and
   `out/<slug>-<platform>.zip` for windows, linux and macos plus
   `out/desktop.json` (files, sizes, SHA-256, `signed: false` for macOS);
   the Linux executable keeps its exec bit inside the zip; a project with an
   editor plugin or `@tool` script is refused before Godot opens it; an
   unknown platform is refused (unit + real-Godot tests).
3. SteamPipe layout (dry): `tools/steam` writes `content/<platform>/`,
   `scripts/app_build.vdf` (Preview on when dry) and one
   `depot_build_<platform>.vdf` per platform, with the game's title and
   version in `Desc`; VDF strings are escaped; no credentials are ever
   written (tests).
4. `tools/steam/upload.sh` skips (exit 0, says why) unless `STEAM_APP_ID`,
   the depot ids, `STEAM_BUILDER_USER` and `STEAM_CONFIG_VDF` all exist;
   with them it would run `steamcmd +login <user> +run_app_build` (tested
   with a fake steamcmd).
5. GodotSteam (MIT) sits behind `BP_GODOTSTEAM=1`, off by default; its
   Godot 4.6 packaging is documented in decision 0045.
6. Gallery: a public or link game page offers "Desktop download" for
   Windows and Linux, and macOS marked unsigned; the route checks the same
   access as the project download, builds once per commit, one build at a
   time, and answers 202 while building (route tests).
7. CI job `desktop-export` (required by `ci`): exports the platformer kit
   for Windows, Linux and macOS through the server exporter, checks the
   executables exist, runs the Linux build headless for 5 s with no errors,
   takes a screenshot from the exported Linux build, generates the SteamPipe
   layout (dry) and runs `upload.sh` (skips).

## Out of scope

- A real Steam upload, Steamworks app setup, store page, achievements.
- macOS signing and notarization (needs an Apple developer account).
- Roblox files (T-36, T-37).
- Party-written export filters for desktop builds (the web preset keeps
  them, T-26d; desktop builds use the server's fixed filters).
