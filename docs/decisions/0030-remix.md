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

- Any game published as public or friends (link) can be remixed by anyone
  with the page, logged in or guest, like starting any party. Private,
  unpublished, taken-down and unknown games all answer 404 the same way.
- "Is it published, which version, which title" is asked through
  `PublishedLookup` (T-29's gallery store). Until T-29 merges, a file
  (`<gamesDir>/.publications.json`, `FilePublications`) stands in.

## Credit chain display

- A link is "ok" while that game exists and is published (friends or
  public). Otherwise it shows "original removed": no title and no link (it
  may have been taken down), but its makers stay credited. Remixes never
  depend on the original at run time, so they keep working.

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
  save. The original's world is untouched.

## The party

- `POST /games/:id/remix` makes the party the same way as `POST /parties`
  (same rate limit, same answer) and sets its `gameSlug` to the remix at
  once. The Director reads `remixOf` when ideate starts: it posts the
  original as a Director pitch card linking the remix game and asks "What do
  you want to change?". Everyone mode: each change is kept when its votes,
  the author counted as a yes, come out above zero (a tie goes to the host).
  Leader mode: the leader's own changes are in, the leader decides the rest.
  Inspire: the vibe vote gives three twists on the original. The winner is
  the base folded with the kept changes, written into the remix's folder.

## Not done

- Merging a remix back into the original (out of scope).
- The remix count walks every game's meta (fine for thousands; an index when
  the gallery grows).
