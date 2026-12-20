# Buddies

## What it does

Every friend has their own AI buddy. It greets them, interviews them with the
ideate questions, drafts a pitch card and posts it only after a clear yes,
relays other friends' cards, explains phase changes and failures in plain
words, and catches up a friend who joins late.

## How it works

- `server/agents/buddy/src/`: `buddy.ts` (conversation), `consent.ts` (regex
  fast path, then a Haiku classifier; a model yes counts only when every word
  is on an allowlist), `memory.ts` (`MemoryStore`, SQLite `buddy_memory` in the
  party server), `catchup.ts` (mid-session join), `hub.ts` (one per party).
- Prompt `agents/buddy/AGENT.md`. Haiku for small talk and routing, Sonnet for
  questions and pitch cards; per-member spend cap from the host's limit.
- The party server connects buddies through `BuddyGateway`
  (`server/app/src/buddy.ts`, `src/agents.ts`; `BUILDPARTY_MODELS` = live,
  fake or none).
- Buddy requests ("make jumps higher") become Director-lane call-outs.
- `keepGenre` (T-96): when the friend's words name a genre and the model's
  pitch card no longer does, the card gets the genre's short label back
  (" (Arena survivor)"), so the Director's genre count still sees it.
- Decision: [0012](../decisions/0012-buddy-agent.md).

## How to test it

- `make buddy-test` (fake models). Live: `make buddy-live` (harness-live suite
  `buddy`, paid).

## Limits

- Text only: voice buddies are not built yet (T-50; the mic button says
  "voice later").
- Content level follows the party's setting (T-31).

## Borrowed from

Ideate question steps from the solo question flow (T-06), which adapted
Summer's game-design skills (MIT).
