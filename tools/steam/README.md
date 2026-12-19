# tools/steam

SteamPipe layout and upload for desktop builds (T-45, decision 0045,
[feature page](../../docs/features/steam.md)).

```sh
make steam-test                                                  # tests (in make test)
node tools/steam/steampipe.mjs layout --builds <desktop export> --out build/steam   # dry layout
tools/steam/upload.sh <desktop export> [--preview] [--set-live beta]                # SKIP without Steam keys
```

`<desktop export>` is what `GodotAdapter.export(game, "desktop", out)` leaves
(`desktop.json` plus `windows/`, `linux/`, `macos/`).

## The layout

```text
build/steam/
  content/windows/ content/linux/ content/macos/   one depot each
  scripts/app_build.vdf                            AppID, Desc, Preview, ContentRoot, BuildOutput, Depots
  scripts/depot_build_<platform>.vdf               DepotID, ContentRoot, FileMapping (*, ., recursive), *.pdb excluded
  output/                                          SteamPipe logs and manifests
  layout.json                                      ids, preview, files per depot
```

Dry (default): `Preview "1"`, placeholder ids (app 1000, depots 1001
windows, 1002 linux, 1003 macos). `--real` needs `STEAM_APP_ID`,
`STEAM_DEPOT_WINDOWS`, `STEAM_DEPOT_LINUX`, `STEAM_DEPOT_MACOS`.

## Going live (Mike, once)

1. Steamworks: create the app; add three depots and set each one's OS
   (Windows, Linux + SteamOS, macOS) in the app admin; note the ids.
2. Create a builder Steam account with only "Edit App Metadata" and
   "Publish App Changes To Steam" for this app.
3. On any machine: `steamcmd +login <builder> +quit`, approve Steam Guard,
   then `base64 -w0 ~/Steam/config/config.vdf` (or `~/.steam/steam/config/`).
4. Store `STEAM_APP_ID`, the depot ids, `STEAM_BUILDER_USER` and
   `STEAM_CONFIG_VDF` as secrets of a protected environment (never `ci`).
5. Run `upload.sh <export> --preview` first, then without `--preview`
   (optionally `--set-live beta`). Set the default branch live in Steamworks.

Never commit `config.vdf`, a password or the base64 token.
