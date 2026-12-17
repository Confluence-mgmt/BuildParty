# 0030: remix a published game (T-30)

Status: accepted. Builds on 0027 (M4 identity, storage, sharing) and 0028
(game store).

## What a remix is

- A new game repo made by `GameStore.create(id, { fromTag })` from the
  original's **published** version only: that tag's history (code, kit
  attribution, license files and the recipe: GameSoul, style bible, assets
  manifest) comes along; the original's other tags do not.
- `GameMeta.remixOf` = `{ gameId, version, title, authors, chain, commit,
  base }`, written once by `create()` and never changed: the credit chain is
  frozen at remix time (nearest first). `authors` is the original's own
  credits. The remix's `credits` start empty, so each generation credits only
  its own makers; the export README credits commits after `commit` only and
  lists the chain under "Remix of".
- `base` holds the original's pitch, genre line and mechanics, so the
  Director's opening never depends on files the remix party then rewrites.

## Who can remix

- Any **public** game can be remixed by anyone, logged in or guest, like
  starting any party. Friends-only games can't: their "anyone with the link"
  promise would be weak because game ids are guessable slugs, and a remix
  copies the code and recipe. Private, friends-only, unpublished,
  taken-down and unknown games all answer 404 the same way.
- `POST /games/:id/remix` takes the per-IP party limit before it makes the
  repo, and a remix made for a request that then fails is removed for good
  (not to `.trash`), so failed requests can't fill the disk.
- "Is it published, which version, which title" is asked through
  `PublishedLookup`: the gallery's (T-29) live published version, not
  unpublished and not hidden. The gallery shows its Remix button only for
  public games. `FilePublications` (a JSON file) remains for unit tests.

## Credit chain display

- A link is "ok" while that same game exists (its `createdAt` matches the
  frozen one, so a new game reusing a deleted id is not the original) and is
  published as public. Otherwise it shows "original removed": no title, no
  link and no pitch (it may have been taken down), but its makers stay
  credited. The export README uses the same rule. Remixes never depend on
  the original at run time, so they keep working.
- `authors` are the original's credits when the remix is made, which can
  name someone credited after the published version (accepted for now).

## License block

- A remix is a derivative work. When any asset in `.buildparty/assets.json`
  at the published version has a license that forbids derivatives (Creative
  Commons ND, "no derivatives", "all rights reserved", "proprietary", "may
  not be modified"), the remix is refused with the file and the reason. An
  unreadable manifest also blocks (it can't be checked). The providers'
  licenses (OpenAI, FLUX schnell, placeholder) allow it.

## Start from their world

- Copies the newest T-24 save of the original game, from any party that
  worked on it (`meta.parties`), into the remix party's world as a "restore"
  save. The original's world is untouched. Publishing a game publicly
  shares its newest world with remixers (T-29's publish page should say so).
- The save may come from a newer build than the published version; T-24's
  `migrate_state` and fallback rules apply when the remix loads it. If the
  copy fails the party still starts (fresh) and the answer says
  `world: "failed"`.

## The party

- `POST /games/:id/remix` makes the party the same way as `POST /parties`
  (same rate limit, same answer) and sets its `gameSlug` to the remix at
  once. The Director reads `remixOf` when ideate starts: it posts the
  original as a Director pitch card linking the remix game and asks "What do
  you want to change?". Everyone mode: each change is kept when its votes,
  the author counted as a yes, come out above zero (a tie goes to the host).
  Leader mode: the leader's own changes are in, the leader decides the rest.
  Inspire: the vibe vote gives three twists on the original (the model sees
  the original first). The genre, and so the kit line, stays the original's:
  the remix folder already holds the original's code. The winner is
  the base folded with the kept changes, written into the remix's folder.

## Not done

- Merging a remix back into the original (out of scope).
- The remix count walks every game's meta (fine for thousands; an index when
  the gallery grows).
