# 0061b: room codes and buddy quick replies

Status: accepted (UI-2, hybrid UI spec v1 rows 2 and 3).
Reversible: two additive routes, one optional protocol field, client screens.

## What we chose

- **A room code is a short word that opens an invite, not a credential.**
  `POST /parties/:id/code` (host or member token) gives the party a 4-letter
  word from a hand-checked list of about 220 friendly words (MOSS, FERN, KITE).
  The server makes the code its own invite, so revoking the shared link does
  not kill the code and the other way round. `GET /code/:code` returns that
  invite token; the friend then sees the normal join page, picks a name and is
  seated through the invite flow like any link.
- **Unique while live, in memory.** A code is freed when its invite is revoked
  or expires, or 24 hours after the party page last asked for it. A restart
  forgets codes; the party page asks again and gets a fresh one.
- **Its own tight limit.** A 4-letter word from about 220 is guessable, so
  lookups get 10 a minute (burst 5) per client on top of the route class
  (`auth`), loopback included. A guess that lands only reaches a join page; the
  host sees every new seat fill in their colour.
- **Quick replies come from the buddy, as data.** `buddy-say` gets an optional
  `choices` field (2 to 4 strings of at most 60 characters), additive with no
  protocol version change: older clients ignore it. A chip tap sends the chip's
  words as ordinary `chat-to-buddy`, so the buddy reads a tap exactly as it
  reads typing; each chip is picked so the existing regexes in
  `server/agents/buddy/src/words.ts` understand it without a model. The client
  adds "Say it my way" itself.
- **"Posted to Board" is derived on the client** from the Board: a new card
  authored by me, arriving while I am chatting with my buddy, adds a preview
  to my chat. No new server message.

## Why

Mike wants friends to join over voice chat as fast as Jackbox or Kahoot, and
non-experts to pick options instead of typing (Rosebud). Keeping the code a
pointer to an invite means no new authentication path; keeping chips as the
buddy's own words means the buddy logic and its tests stay the single source
of truth.

## Alternatives

- Codes as the join credential (Jackbox): simpler, but a new auth path and a
  guessable one. Rejected.
- Chips carrying an intent id instead of words: needs a second input path in
  every buddy stage. Rejected for now; words are enough for yes/no questions.
- Codes in SQLite: survives restarts, but adds a table and a migration for a
  value the page can simply ask for again. Not now.
