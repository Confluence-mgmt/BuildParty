# Gallery

## What it does

Hosts publish a game version as private, link-only or public. The gallery
lists public games (search, sort by new, plays or remixes, genre, content
level); each game page plays the real build in place and shows credits,
versions, the recipe, Remix, Download, Desktop download (Windows, Linux,
macOS unsigned; T-45, [Steam and desktop builds](steam.md)) and Report.

## How it works

- `server/gallery/src/`: `routes.ts` (publish, list, game page, recipe),
  `store.ts` (`gallery_games`, `gallery_plays`), `access.ts` (`canView`: one
  check for page, recipe, plays, builds and `/play`), `recipe.ts` (frozen and
  scrubbed recipe), `checks.ts` (publish checks seam to [safety](safety.md)).
- Builds served sandboxed at `/gallery-files/...` (iframe without
  `allow-same-origin`, CSP sandbox); build hashes checked on every file.
- Web: `/gallery`, `/gallery/:slug`, `/me/publish`.
- Decisions: [0029](../decisions/0029-gallery.md),
  [0031b](../decisions/0031b-gallery-access.md).

## How to test it

- `make gallery-test`; `server/app/tests/gallery*.test.ts`; Playwright
  `gallery.e2e.spec.ts` in `make party-e2e`; `make remix-e2e`.

## Limits

- Publishing needs an account. No comments or ratings beyond playtest fun.

## Borrowed from

Recipe pages copy the "remix a public game as a base" idea from Tesana; the
code is ours.
