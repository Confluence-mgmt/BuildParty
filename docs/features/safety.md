# Safety

## What it does

Every publish is checked against the written content policy (7 blocked
categories). Games, parties and viewers have content levels (everyone, teen,
mature). Players can report a game; enough distinct reporters hide it, and an
admin queue at `/admin` hides, restores, unpublishes and bans.

## How it works

- Policy [content.md](../policy/content.md), also the classifier's system
  prompt.
- `server/safety/src/`: `checks.ts` (`PublishChecks.run()`: IP guard, Haiku
  text and vision checks, fails closed), `classifier.ts`, `extract.ts`,
  `levels.ts`, `store.ts` (reports, hash-chained audit log), `safety.ts`
  (routes at `/safety`).
- Files that are exact copies of our own kits and vendored templates
  (`KNOWN_ROOTS` in `extract.ts`: `games/_kits`, `games/_roblox`,
  `games/_shared`, `vendor`) are skipped by the text and image checks; only
  what a party changed or added goes to the model. The Roblox kits joined
  the list in T-46: before that no Roblox game could be published (debug
  log D-010).
- Decisions: [0031](../decisions/0031-publish-safety.md),
  [0031b](../decisions/0031b-gallery-access.md).

## How to test it

- `make safety-test`; `server/app/tests/safety.test.ts`,
  `server/safety/tests/t31b.test.ts`. Live: `make safety-live` (paid, not run).

## Limits

- No admin account until the hosted setup (admin id waits for "go hosted").
- Legal pages are drafts for a lawyer ([legal](../legal/README.md)).

## Borrowed from

Our own; the IP guard comes from the T-06 question flow.
