# vendor/genex: the Genex desktop Godot plugin (BuildParty notes)

This file is ours; everything else in this folder is an unchanged copy of
`src/plugins/godot/` from https://github.com/genex-games/genex-desktop at the
commit in `vendor/sources.json` (MIT, see `LICENSE`; the plugin icon redraws
the Godot logo under CC-BY-4.0, see `THIRD-PARTY-NOTICES.md`).

Genex runs these tools inside its Electron app. The TypeScript files
(`backend.ts`, `godot-run.ts`, ...) import Genex's own host modules, so they do
not run standalone. What we reuse directly are the GDScript runners and the
exact Godot command lines the TypeScript builds. T-05 (agent harness) wraps
them as worker tools.

## Tools and how T-05 calls them

Paths are relative to `vendor/genex/src/plugins/godot/`. `<godot>` is the
stock Godot binary (T-02 pins it); `<project>` is the game folder with
`project.godot`. Each command is what Genex itself runs (see the function
named in the last column).

| Tool | Command | Output to parse | Source |
|---|---|---|---|
| new-game | copy `templates/2d/` or `templates/3d/` into the game folder (or a Summer template from `vendor/summer/templates/`), then set the project name | files on disk | `new-project.ts` `createProject` |
| import | `<godot> --headless --path <project> --import` | exit code; stderr errors | `godot-run.ts` `importCall` |
| check | `<godot> --headless --path <project> -s <abs path>/scripts/genex_check.gd` (run after import; keep the script outside the project) | Godot's `SCRIPT ERROR` / `Parse Error` lines with file and line; last line `GENEX_CHECKED <n>` | `godot-run.ts` `checkCall` |
| run-scene | `<godot> --headless --path <project> --fixed-fps 60 --quit-after <seconds*60> [--scene res://x.tscn]` | prints and runtime errors | `godot-run.ts` `runCall` |
| play with keys | `<godot> --headless --path <project> --fixed-fps 60 -s <abs>/scripts/genex_play.gd -- scene=<res://...> frames=<n> keys=<key@start:length;...> shots= most=1` | `GENEX_PLAYED <frames>` | `godot-run.ts` `playCall` |
| screenshot | same as play, but windowed off screen (`--position -10000,-10000 --resolution 1280x720 --disable-vsync`, no `--headless`) with `shots=<frame>:all` and `out=<file prefix>`; needs a GPU or a software GL (lavapipe/xvfb) in CI | `GENEX_SHOT <camera> <frame> <file>` per PNG; cameras in group `genex_shot` | `godot-run.ts` `playCall`, `stills.ts` |
| class-reference | `<godot> --headless --doctool <folder>` once per Godot version, then look up `<folder>/doc/classes/<Class>.xml` | class XML | `class-reference.ts` `referenceCall`, `readClass` |
| web-export | add the Web preset (`web-export.ts` `addWebPreset`), install Web export templates for the exact Godot version, then `<godot> --headless --path <project> --export-release "Genex Web" <out>/index.html` | `index.html` plus `.wasm`/`.pck` | `web-export.ts` `webExportCall` |

Other pieces T-05 and later tasks may want:

- `addon/genex/`: editor bridge and play protocol (Genex's live editor link).
- `addon/genex_multiplayer/`: a Colyseus-based multiplayer addon for web and
  native builds. It talks to `api.genex.games` for identity, so it must be
  pointed at our own Colyseus server before use (see
  `vendor/summer/CLOUD-STUBS.md`).
- `skills/godot.md`, `skills/godot-multiplayer.md`: adapted into
  `.claude/skills/godot/` and `.claude/skills/godot-multiplayer/`.

Do not edit files here. Wrap them from `server/` or the harness folder, and
re-fetch with `scripts/vendor/sync.sh fetch genex` after changing the pin.
