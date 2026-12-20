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
- T-97: publish reads the version once, through `GameStore.snapshot` (one
  `ls-tree` and one `git cat-file --batch`); the key scan, licence check,
  publish checks and the default cover all read from it. Before, each file
  read started two `git` processes and a publish blocked the server for up
  to a minute on a busy machine ([ci](ci.md) "Flaky tests").
- UI-6 (spec 4.10, 4.11): `/gallery` shows shelves (Friends played, New,
  Multiplayer, Remix-friendly) of UI-1 `GameTile`s over an "All games" grid,
  with search, kit chips (`?kit=`), sort and content level. Cards carry
  `loved` (percent of fun ratings 4 or 5, from 5 ratings up), `ratings`,
  `kit`, `multiplayer` and, for signed-in viewers, `friendsPlayed` (accounts
  sharing a party with you who played it). The game page has a big Play,
  "Remix with friends" and tabs About, Recipe, Credits (makers and the remix
  chain as chips). Screen code: `components/GalleryPages.tsx`,
  `components/home/`; decision [0061f](../decisions/0061f-landing-gallery.md).
- Decisions: [0029](../decisions/0029-gallery.md),
  [0031b](../decisions/0031b-gallery-access.md).

## How to test it

- `make gallery-test`; `server/app/tests/gallery*.test.ts`; Playwright
  `gallery.e2e.spec.ts` in `make party-e2e`; `make remix-e2e`.
- UI-6: `server/gallery/tests/ui6.test.ts` (loved, friends played, kits), the
  last test of `server/app/tests/gallery.test.ts` (over HTTP), web unit tests
  in `tests/unit/gallery.test.tsx`, and `tests/e2e/ui6.spec.ts` (axe, 48 px
  taps, 360 px, shelves and Credits on a phone; `BP_SCREENSHOTS=1` writes the
  PR screenshots).

## Limits

- Publishing needs an account. No comments or ratings beyond playtest fun.
- UI-10: a tile with no cover yet shows its kit's thumbnail (`kitThumb` in
  `components/home/kits.ts`, the same art as the landing's kit chips); the
  landing's starter tiles ("Played by friends" on a new server) do too. The big
  letter on a gradient stays only for a game with neither a cover nor a kit.
- Shelves come from one page of the list (24 games); "friends" are only
  people you shared a party with while signed in.

## Borrowed from

UI-6 shelves and tiles follow Roblox experience tiles with Friend Activity
and Spawn's shelves with "% loved"; credit chips follow Dreams' credits and
genealogy (links in the hybrid UI spec v1, section 4). Recipe pages copy the "remix a public game as a base" idea from Tesana; the
code is ours.
