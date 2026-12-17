# 0029: gallery, publishing and recipes (T-29)

Status: accepted. Builds on 0027 (sharing model) and 0028 (game store).

## Where it lives

- `server/gallery/` (`createGallery`), mounted by the party server when it has
  a game store. Published games are one SQLite table (`gallery_games`) in the
  party database, keyed by the game id (its slug); plays are deduplicated in
  `gallery_plays`.
- Web pages: `/gallery` (grid), `/gallery/:slug` (game page with Play and the
  Recipe tab), `/me/publish` (host picks a game and version).
- Not `/play`: `/play/<slug>/` already serves party builds (T-15/T-16) and
  `/play/:partyId` is the world proxy (T-22). `/play` alone redirects to
  `/gallery`.

## Publishing

- Only an account holding the host seat of a party that made the game
  (`GameMeta.parties`, T-28) can publish, change visibility or unpublish.
  Admins can unpublish. Every mutating route uses T-27's guards
  (`Auth.requireAccount`: same-origin JSON, session, CSRF).
- The host picks a tag that has a web build. Publishing runs the publish
  checks (`PublishChecks`, T-31; a stub that passes until it is wired), then
  freezes: tags never move (T-28) and the version's build is copied once into
  the object store (`games/<id>/builds/<version>/`). Every playtest freeze now
  stores its build there too (`storedPreview` in `server/app/src/agents.ts`),
  so a party build folder changing later never changes a published game.
- The recipe is built and redacted at publish time and stored with the row,
  so the page never reads the repo per view.
- Unpublish keeps the row (with `unpublishedAt`) so remix credit chains can
  say "original removed" and a republish keeps the link key, build key and
  play count.

## Who sees what

| | logged out | guest of the making party | signed-in stranger | maker (account) | host | admin |
|---|---|---|---|---|---|---|
| public | yes, listed | yes | yes | yes | yes | yes |
| link | with `?k=` | yes | with `?k=` | yes | yes | yes |
| private | no | yes | no | yes | yes | yes |
| hidden (T-31) or unpublished | no | no | no | no | yes | yes |

A guest proves their seat with the party's member or host token
(`Authorization: Bearer`, `?party=`), the same proof the export uses. "No" is
always a 404, never a 403, so a private game's existence is not told.
Downloads follow the same rule for the published version only (the T-28
export's `allow` hook), never for private games; party tokens keep working as
before. A download by anyone outside the making party gets the recipe files
scrubbed the same way as the recipe page, and publishing is refused (422)
while any exported text file of that version holds a provider key or a
private key block (known limits: text files over 2 MB are not scanned, and
a bare `token = "<random>"` in game code is not matched). Credits show another game's title only while it is a live
public game; otherwise the title frozen at remix time (T-30) or "a friends'
game".

## Builds run sandboxed

Games are made by agents from user prompts, so a build never runs with the
site's origin: the iframe has `sandbox="allow-scripts allow-pointer-lock
allow-popups"` (no `allow-same-origin`) and every build file is served with
`Content-Security-Policy: sandbox ...` (also when opened directly), plus
`Access-Control-Allow-Origin: *` because the build's own fetches (`.wasm`,
`.pck`) then come from an opaque origin. Build URLs carry a random build key
that is the capability: it rotates when the game narrows (public to link to
private), is hidden or is unpublished, so old URLs die. Build files, style
frames and covers of a hidden or unpublished game are 404 (covers stay
visible to owner and admin); a private game's cover needs a maker. The
party's own `/play/<slug>/` and `/play/<slug>--v<n>/` folders of a published
game get the same sandbox CSP.
A Godot 4.6.3 web export of `games/smoke` was checked to boot in this sandbox
(see the T-29 PR). A separate play host (R2 public bucket or Pages) can
replace this later without changing the pages.

## Recipe redaction

Built from an allow-list (T-28's `isRecipe`: GameSoul.md, style-bible.md,
plan.json, plan-history/, prompts/, style frames, assets.json) plus the
version list and playtest scores (counts and averages, never the notes).
Buddy chat, memory, tokens and run logs are never read. Every string is then
scrubbed: email addresses, provider keys (Anthropic, OpenAI, AWS, GitHub,
Slack, Google, fal), private key blocks, `token=`/`password:` style values,
and long random-looking strings (party tokens). Lane owners are shown by
display name, never by member id. Tests plant each kind of secret and fail
if any reaches a response (`server/gallery/tests/recipe.test.ts`,
`server/app/tests/gallery.test.ts`).

## Counters

Plays: once per viewer per game per UTC day: the account when signed in,
else an httpOnly `bp_viewer` cookie, and at most 20 counted plays per client
address (`TRUSTED_PROXY` aware) per game per day, so dropping the cookie
can't pump the count.
Remixes: counted from the store (games whose `remixOf` or `fromTag` names
the original; cached 30 s). Fun: the average of every T-16 playtest score.

## Seams for T-30 and T-31

- `opts.gallery.checks` (`PublishChecks.run(input) -> {pass, issues, level?}`;
  T-31 requires `publisherId`, which the gallery sends),
  `opts.gallery.report(req, res, slug)`, `opts.gallery.remixUrl(slug, version)`.
- `PartyServer.gallery.control`: `setHidden`, `unpublish`, `describe`.
- `PartyServer.gallery.published(gameId)` for T-30's remix source.

## Guesses to confirm

Covers are the newest world thumbnail (T-24), else the newest style frame;
"Make a new cover picture" uses T-25's router (the keyless placeholder unless
an image key is set). The viewer's content level is kept in the browser until
T-31 adds an account setting. 24 games per page.
