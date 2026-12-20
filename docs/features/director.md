# Director

## What it does

The Director runs ideation for the group. Three group modes: everyone pitches
(overlap and conflict cards, 2 or 3 merged cards, vote, runoff), one leader
(the leader's pitch is the base, others suggest), and inspire us (vibe chips,
3 pitch cards, vote). On a winner it writes the game's `GameSoul.md` and moves
the party to realize. It also opens remixes and clusters playtest notes.

## How it works

- `server/agents/director/src/`: `director.ts` (modes), `merge.ts` (merged
  cards), `soul.ts` (GameSoul writer from T-06; `splitAddOns` and
  `promisesParked` keep parked add-ons out of the pitch), `model.ts` (Opus
  with checks and built-in fallbacks).
- Genre (T-96, `genreFor` in `soul.ts`): when most of the friends' own pitch
  cards (at least 2, counted once per friend) name one genre, it wins over
  the winning or merged card's wording. Live models had turned platformer
  pitches into a "candy factory puzzle" and a "sunset pond racer", and the
  game got a kit with no hot reload. Without a majority the winner's text
  decides, as before.
- Prompt `agents/director/AGENT.md`. Cap: $1 of model use per party.
- Remix opening: the original as a Director pitch card, then "What do you want
  to change?" (T-30).
- Decision: [0013](../decisions/0013-director.md).

## How to test it

- `make director-test` (fake models, every mode, remix modes). Live:
  `make director-live` (paid).

## Limits

- Solo party gets 2 counter-pitches and a vote; no deeper solo coaching.

## Borrowed from

GameSoul format from Summer's brainstorm skill (MIT, `vendor/summer`).
