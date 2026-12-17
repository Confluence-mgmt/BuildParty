# T-30: remix a public game as your base

- Wave: M4 wave 2 (with T-29 gallery, T-31 publish safety) · Depends on: T-27, T-28 merged · Milestone: M4
- Allowed protected paths: (none)

## Goal

Like starting from a friend's Minecraft world: take any published game,
start a party on top of it, and make it yours.

## Files

`server/remix/` (new); small hooks in `server/gamestore` (`GameMeta.remixOf`,
the export README's credit chain), `server/app` (remix routes, party
creation with a game), `server/agents/director` (a remix opens from the
original's GameSoul), `app/web` (the remix page, the lobby banner);
`Makefile`; decision 0030.

## Do

1. Remix on a published game (login or guest): `GameStore.create(fromTag)`
   with `remixOf {gameId, version, title, authors, chain}`; the recipe
   (GameSoul, style bible, assets manifest) comes along with the code; a new
   party starts on it with the remixer as host. "Start fresh" or "start from
   their world" (copies the latest T-24 save).
2. Ideate for a remix: the Director opens with "Here's what this game is.
   What do you want to change?" and treats the original GameSoul as the base
   pitch, in all three group modes.
3. Credit chain on the remix page and in the exported README; frozen at remix
   time; "original removed" when an ancestor is unpublished or deleted, and
   the remix keeps working.
4. Licenses: kit attribution and asset licenses carry over; remixing is
   blocked, with the reason, when an asset in the manifest forbids
   derivatives.
5. Remix count on the original and a Remixes tab of public remixes.

## Acceptance checks (each becomes a test, written first)

- 3 generations: remix, edit, publish, remix again; the credit chain is right
  at every step and in the export README (`server/remix/tests/chain.test.ts`).
- Unpublishing or deleting the original keeps the remix playable (same file).
- The license block (`server/remix/tests/license.test.ts`, and a 409 from the
  route in `server/app/tests/remix.test.ts`).
- "Start from their world" copies the T-24 save (`server/app/tests/remix.test.ts`).
- The Director opens a remix in everyone, leader and inspire mode
  (`server/agents/director/tests/remix.test.ts`).
- Playwright: Remix from the game's remix page, then the party lobby with the
  original's pitch loaded (`app/web/tests/party-e2e/remix.e2e.spec.ts`).
- `ci` green; PROGRESS.md updated.

## Out of scope

Merging remixes back into the original. Publishing itself and the gallery
(T-29). T-29 merged first, so this PR wires the gallery in as "is this game
published" and points its Remix button at the remix page.
