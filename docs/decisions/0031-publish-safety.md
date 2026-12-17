# 0031: publish safety, content levels, reports

Status: accepted (T-31, orchestrator call, reversible). Revisit before a public launch.

## What we chose

- **One policy file, two readers.** `docs/policy/content.md` is shown to
  people at publish time and is the classifier's system prompt. Seven
  categories block at every level: sexual content involving minors, explicit
  sexual content, hate, harassment, targeting real people, extremism, someone
  else's game or brand. "Explicit sexual content" was added to the brief's
  list so that "mature" never means porn.
- **Three layers, code decides.** T-06's IP guard (instant, no model), then
  Haiku 5.5 (`claude-haiku-5-5`) on text and on images, with structured
  output: per item the categories hit and the lowest level it fits. Code turns
  that into issues. Any model error, refusal, skipped item, spend cap or a
  missing key **blocks** (fail closed). Live mode makes one classifier per
  publish with a $0.50 cap.
- **What is read.** Every file of the version except `.godot/` and `.git/`.
  Pictures are found by their bytes (PNG, JPEG, GIF, WebP, whatever the
  extension) and go to the vision check with the cover. Godot text files
  (`.tscn`, `.tres`, `project.godot`, `.cfg`): every string, multi-line ones
  included. GDScript, C# and shaders: string literals (triple-quoted too).
  JSON: every string value. Any other UTF-8 file (`.md`, `.txt`, `.csv`,
  `.po`, `.dialogue`, `.ink`, `.import`...): the whole text. Only `res://`,
  `user://`, `uid://` and web addresses are dropped (plain paths are read); single words, code-like tokens and long
  texts are kept, and a token like `Sponge_Bob` is also sent as
  `Sponge Bob` so word checks match (also for `/`). Sound and font files
  are skipped only when their bytes start with a real sound or font
  signature; anything else under those names is sniffed like any file. Pictures
  the vision API can't take (SVG, BMP, TGA...), 3D models, binary
  `.scn`/`.res`/`.translation` and any other binary block with what to do
  (fail closed). Files byte-identical to our kit and vendored files
  (`games/_kits`, `games/_shared`, `vendor`) are skipped, so a kit game costs
  only what the group added. Limits: 48 new images, 80,000 characters, 3.75 MB
  a picture; over a limit blocks with what to do. `publisherId` is required,
  so a ban can't be skipped. Follow-up: pixel data embedded inside a text
  resource (an `Image` sub-resource) is read as text, not looked at; and a
  sound or font file is judged by its first bytes only, so data hidden after
  a real header is not read.
- **Content levels** everyone / teen / mature per party, per game (falls back to
  the party's) and per viewer (gallery default "everyone"). The party's level
  is the last line of every buddy system prompt and of every image prompt.
  Publishing blocks when the check rates the game above its set level.
- **Reports** need an account (T-27): one open report per account per game,
  5 an hour and 20 a day per account. 3 distinct open reporters
  (`SAFETY_REPORT_THRESHOLD`) hide the game pending review; the hide is one
  conditional update, so reports that arrive together hide it once. After an
  admin restores a game, its earlier reporters no longer count toward
  auto-hide (their reports still reach the queue). Without the gallery's
  game list (`describe`) reports are refused. Guests can't
  report, so a crowd of throwaway tabs can't hide a game (accounts are
  passkeys, still cheap: an admin restores, and restore clears the reports).
- **Admin** = `isAdmin` from `ADMIN_ACCOUNT_IDS` (T-27). Actions: hide,
  restore, unpublish, ban and unban from publishing. Each writes one row to
  `safety_audit`, which SQLite triggers make append-only and a SHA-256 chain
  makes tamper-evident (`intact` on `/safety/admin/audit`). A gallery call
  that fails writes no row and changes nothing.
- **Seam with T-29** (agreed between the threads): `PublishChecks.run(input)`
  with `{gameId, version, title, pitch, tags, contentLevel, cover?, read(path),
  files, publisherId?}`, `report(req, res, slug)` for the gallery's own report
  route, and `GalleryControl {setHidden, unpublish}` plus `describe(slug)` that
  the gallery hands to `createPartyServer({ moderation })`.

## Guesses to revisit

Threshold 3, rate limits 5/h and 20/day, 48 images, $0.50 per publish, Haiku
prices from the buddy's table. Human moderation staffing and terms of service
text are pre-launch items for Mike.
