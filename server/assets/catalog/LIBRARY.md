# `assets/library/` inside a game

What `assets.import` (T-52) writes into a game folder. Agents read it; people
never need to edit it by hand.

```text
games/<slug>/
  assets/library/<source>/<pack>/<path in the pack>   the asset files, as in the pack
  assets/library/.../<name>.glb.import                Godot import settings (scene)
  assets/library/.../<name>.png.import                2D texture: lossless, no mipmaps
  assets/library/.../<name>.frames.tres               SpriteFrames for a sprite sheet
  .buildparty/assets.json   "library": one line per asset (class, SPDX, author, credit, sha256)
  .buildparty/credits.json  credits screen data: required (CC-BY), thanks (CC0), source rules
```

- `<source>` is `kenney`, `quaternius`, `polyhaven`, `ambientcg`,
  `community` or `upload`; `<pack>` is the pack slug; path parts keep the
  pack's own folders (characters other than letters, digits, `.`, `_`, `-`
  become `_`), so a glTF finds its `.bin` and textures by relative uri.
- One format per asset: the best Godot format the asset has (GLB, glTF, FBX,
  OBJ; PNG; OGG, WAV, MP3; TTF, OTF). Importing another format replaces the
  manifest line.
- Importing again with the same file does nothing (`reused: true`).
- Never copy library files in some other way: the manifest line is what
  carries the licence and credit into credits, recipe and remixes.
