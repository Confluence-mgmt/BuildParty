## UI-2: invite, lobby, buddy chat

### Done

UI-2 (wave 2 of the UI overhaul, hybrid UI spec rows 2 and 3): 4-letter room
codes (the host makes one with `POST /parties/:id/code`; "Turn room code off"
sends `DELETE` and the code stays off until "Turn room code on" sends
`{enable: true}`; a dead code revokes its invite, which also expires 20
minutes after its last renewal; `GET /code/:code` is limited per client, per /48, server-wide
and by a miss budget) shown at 64 px with a QR code and Copy link; join by code on the
landing page and `/join`; six seat circles with dashed Invite slots; a name
dice; the host's "Everyone's in, start" / "Play solo?" button; buddy chat with
owner-colour bubbles, quick-reply chips from a new optional `buddy-say.choices`
field (the real buddy sends them on "May I post this?" and on card reactions)
plus "Say it my way", a mini sticky card with "Posted to Board", and a header
with the buddy's mood dot and the open question pinned. The chat log no longer
puts list items in a `role=log` (axe now covers the chat). Feature page
[lobby-and-chat.md](../features/lobby-and-chat.md), decision
[0061b](../decisions/0061b-room-codes-and-quick-replies.md)
([task](../tasks/UI-2-lobby-chat.md)).

### Notes for later UI tasks

- Selectors: `chat-msg` (every chat message; the log no longer has `li`),
  `seat-filled` (one per member; the old `.members .member` list is gone),
  `start-phase` (the host's start button, any phase), `room-code`,
  `copy-link`, `seat-filled`, `seat-open`, `code-input`, `code-join`,
  `room-code-toggle`, `room-code-off`, `name-dice`, `quick-reply`, `say-my-way`, `posted-card`, `posted-to-board`,
  `buddy-mood`, `pinned-question`.
- The QR code's accessible name is now "QR code to join this party" (the old
  name contained "invite link" and clashed with `getByLabel("Invite link")`).
- In the lobby the rail's seat list is hidden: the seat circles are the member
  list there.
- Follow-up: chips for interview questions (needs option ids in the flow).
