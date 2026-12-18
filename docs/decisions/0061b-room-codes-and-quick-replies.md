# 0061b: room codes and buddy quick replies

Status: accepted (UI-2, hybrid UI spec v1 rows 2 and 3).
Reversible: two additive routes, one optional protocol field, client screens.

## What we chose

- **A room code is a short word that opens an invite, not a new auth path.**
  `POST /parties/:id/code` with the host's token gives the party a 4-letter
  word from a hand-checked list of about 220 friendly words (MOSS, FERN, KITE)
  and makes it its own invite; a member's token only reads the code (a member
  cannot open a new invite the host never made). `DELETE /parties/:id/code`
  (host) turns it off and revokes that invite, and it stays off (the host
  page's refresh does not bring it back) until the host sends `POST` with
  `{enable: true}` from "Turn room code on"; revoking the invite any other
  way kills the code too. `GET /code/:code` returns the invite token: whoever
  holds a live code can take a seat, exactly like whoever holds the link. The
  friend still sees the normal join page, picks a name and is seated through
  the invite flow, and the host sees every new seat fill in their colour.
- **Short-lived, in memory.** The host's party page renews the code every
  minute; a code unused for 15 minutes is freed, so only parties that are open
  right now hold one. Every way a code dies (unused, its word taken over,
  turned off) revokes its invite, and the invite itself expires 20 minutes
  after the code's last renewal, so a token handed out by a code never
  outlives it by more than 5 minutes. A restart forgets codes; the page asks
  again and the old invites expire on their own.
- **Guessing is throttled, not impossible.** About 220 words means a guess can
  land, so lookups have their own limits on top of the `auth` class: 10 a
  minute per client, 30 per IPv6 /48, 120 for the whole server, and a
  server-wide budget of 60 unknown codes a minute. Past that budget every
  lookup, hits included, pauses for 30 seconds, so a flood of guesses cannot
  tell hits from misses. Joining by code may pause during an attack, and
  cheaply: about 6 clients at their per-client limit keep it paused. The link
  and QR still work.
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
- A word list of 1,000 or more: every word must be checked by hand for
  anything rude, and the miss budget plus the 15-minute life already keep the
  live pool small. Revisit if the server ever holds hundreds of open parties.
- Any member making the code: easier for friends, but it opens a new invite
  behind the host's back. Rejected (found in review).
