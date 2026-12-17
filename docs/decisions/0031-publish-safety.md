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
- **What is read.** Title, pitch, tags; the recipe (`.buildparty/*.md`,
  `plan.json`, `assets.json` prompts); player-facing strings from `.tscn`/`.tres`
  text properties, GDScript string literals and SVG text; every PNG, JPEG,
  GIF and WebP plus the cover. Files byte-identical to our kit files
  (`games/_kits`, `games/_shared`) are skipped, so a kit game costs only what
  the group added. Limits: 48 new images, 80,000 characters, 3.75 MB a
  picture; over a limit blocks with what to do.
- **Content levels** everyone / teen / mature per party, per game (falls back to
  the party's) and per viewer (gallery default "everyone"). The party's level
  is the last line of every buddy system prompt and of every image prompt.
  Publishing blocks when the check rates the game above its set level.
- **Reports** need an account (T-27): one open report per account per game,
  5 an hour and 20 a day per account. 3 distinct open reporters
  (`SAFETY_REPORT_THRESHOLD`) hide the game pending review. Guests can't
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
