# Remix

## What it does

Anyone can remix a public game: a new party starts from the published
version, optionally from its world save, with the original as the Director's
opening pitch. The credit chain ("Remix of X by Y") is kept for every
generation.

## How it works

- `server/remix/src/`: `remix.ts` (`createRemix` from the published version
  only), `snapshot.ts` (one commit with no history: only what the public export
  holds), `licenses.ts` (an asset that forbids derivatives blocks the remix),
  `worlds.ts` (`copyWorld`, only the save frozen at publish),
  `publications.ts`. T-97: the licence check reads the version through
  `GameStore.snapshot` (a few git processes, not two per file).
- Party routes `server/app/src/remix.ts`: `GET /games/:id/remix-info`,
  `POST /games/:id/remix`. Web `/remix/:gameId`.
- Decisions: [0030](../decisions/0030-remix.md),
  [0030b](../decisions/0030b-remix-snapshot.md),
  [0033](../decisions/0033-party-web-builds.md).

## How to test it

- `make remix-test` (3 generations, unpublish and delete, license block),
  `make remix-e2e` (CI job: two friend groups publish, remix, republish).
  Live: `make remix-live` (paid, never run).

## Limits

- Only public games can be remixed.

## Borrowed from

Tesana's remix-as-a-base idea.
