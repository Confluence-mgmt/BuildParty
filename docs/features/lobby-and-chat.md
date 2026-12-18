# Lobby, invite and buddy chat (UI-2)

## What it does

- **Room code.** The invite card shows a 4-letter room code at 64 px (say it
  over voice chat), a QR code (scan it from the sofa) and a **Copy link**
  button, then the link itself, Discord-ready text and the phone's share menu.
  Friends type the code on the landing page ("Have a room code?") or at
  `/join`, then pick a name as usual. The host's page makes the code and
  renews it every minute; friends' pages show the same code.
- **Seats.** Six seats as circles: friends in their seat colour (host badge),
  open seats as dashed **Invite** slots that jump to Copy link. The name field
  has a dice button for a fun name. The host's lobby button reads
  **Everyone's in, start**; alone it is **Play solo?**.
- **Buddy chat.** Bubbles carry the owner's colour on their edge. A buddy
  question ends with quick-reply chips plus **Say it my way** (focuses the
  input). When the buddy posts a card for you, a mini sticky card with
  **Posted to Board ↗** appears (it opens the Board). The chat header shows the
  buddy's name and a mood dot (Listening, Thinking, Needs you); an open
  question that has scrolled out of view is pinned under the header.

## How it works

- Server: `server/app/src/roomcode.ts` (word list, `RoomCodes`), routes
  `POST /parties/:id/code` (host makes, member reads), `DELETE
  /parties/:id/code` (host turns it off; it stays off until the host's
  "Turn room code on" sends `POST` with `{enable: true}`) and `GET /code/:code` (its own
  per-client, per-/48, server-wide and miss limits) in `server/app/src/server.ts`,
  inventory and limits in `server/app/src/limits.ts`
  ([routes.md](../ops/routes.md)). Mock server: the same routes in
  `app/web/mock/server.ts`.
- Protocol: `buddy-say.choices` (optional, 2 to 4) in
  `packages/protocol/src/index.ts` ([protocol.md](../protocol.md)). The room
  forwards a valid set (`server/app/src/room.ts`); the buddy sends
  `CONSENT_CHOICES` ("Yes, post it", "Change something", "Drop it") on every
  "May I post this?" and `REACTION_CHOICES` ("Love it", "Not for me") on every
  relayed card (`server/agents/buddy/src/buddy.ts`).
- Client: `components/ShareSheet.tsx`, `components/PartyPanel.tsx`,
  `components/lobby/` (`SeatCircles`, `JoinByCode`, `nameDice`, `lobby.css`),
  `components/JoinPage.tsx` (`/join` and the dice), `components/ChatPanel.tsx`
  and `components/chat/` (`mood.ts`, `chat.css`). `lib/partyState.ts` adds
  `choices` to chat entries and turns my new cards into "Posted to Board"
  entries. `PartyPage` fetches the room code once the party is joined.
- Decision: [0061b](../decisions/0061b-room-codes-and-quick-replies.md).

## How to test it

- `cd server/app && node --import tsx --test tests/roomcode.test.ts` (word
  list, uniqueness, expiry, revoke, routes, rate limit, choices pass-through).
- `cd server/agents/buddy && node --import tsx --test tests/choices.test.ts`
  (every chip does what its words say, with no model).
- `cd app/web && npx vitest run tests/unit/lobby-chat.test.tsx`.
- `cd app/web && npx playwright test lobby-chat.spec` (join by code on a
  phone, a chip posts a card, axe, 48 px taps, 360 px;
  `BP_SCREENSHOT_DIR=<dir>` writes the screenshots).

## Limits

- A live code works like the invite link: anyone who guesses one can take a
  seat. Lookups are throttled (see the decision), not impossible to guess.
- Codes live in memory: a server restart gives the party a new code. A code
  unused for 15 minutes is freed. Every way a code dies (15 minutes unused,
  another party taking its word, the host turning it off) revokes its invite,
  and each code's invite expires by itself 20 minutes after its last renewal,
  so a restart leaves no invite that works for good.
- The host's invite card has "Turn room code off" / "Turn room code on"
  (`room-code-toggle`); while off, the card says so and the link and QR keep
  working. The off switch is in memory too: a restart turns the code back on.
- The miss budget is server-wide, so about 6 clients guessing at their
  per-client limit (or two IPv6 /48s) can keep joining by code paused for
  everyone, again every 30 seconds. The invite link and QR keep working
  through a pause.
- About 220 words: past that many live parties, new parties get no code and
  show the link and QR only (503 from the route).
- Interview questions (genre, core loop, mechanics) have no chips yet: their
  option labels are long and the flow reads letters; a later task can give the
  flow an option id per chip.
- The mock buddy offers "Yes, make it a card" and "Not yet"; the real buddy's
  chips are listed above.

## Borrowed from

- Jackbox room codes read out loud
  ([support](https://support.jackboxgames.com/hc/en-us/articles/15794759479959-How-do-I-join-a-game)).
- Kahoot game PIN, QR code and nickname generator
  ([support](https://support.kahoot.com/hc/articles/360039890713)).
- Discord activities: prompt to invite when below the minimum player count
  ([design patterns](https://docs.discord.com/developers/activities/design-patterns)).
- Rosebud clarifying questions as options ([tutorial](https://rosebud.ai/tutorial));
  Roblox Assistant quick actions ([guide](https://create.roblox.com/docs/en-us/assistant/guide)).
- QR codes: `qrcode-generator` (MIT), already used by T-43.
