## UI-3: Board + style vote (hidden, timed votes)

### Done

UI-3: Board canvas and style vote with hidden, timed vote sessions (M6 wave 2, hybrid UI spec rows 4 and 5). Server: `startVote`, `voteDone`, `revealVote`, `endVote`, `boardView` and `sessionView` in `packages/board`; per-member patches in the party room so no state patch shows another member's pick; ends on the timer, everyone done or the host's Reveal; tie rules unchanged; protocol 5 (`vote-done`, `vote-reveal`). Client: three frames (Game idea, World, Rules) of sticky cards in the poster's colour with agents on cards, the VoteSession bar ("Pick your N · timer · N of M done · I'm done"), swipe to pick on phone, a reveal that drops dots in seat colours and crowns the winner, and a style vote of three large style cards with "Describe your own". Feature page [board.md](../features/board.md), decision [0061c](../decisions/0061c-hidden-votes.md), [task](../tasks/UI-3-board-style-vote.md), screenshots in `docs/screenshots/UI-3/`.

### Notes for later tasks

- Cards are `[data-testid="card"]` with `data-card-id` and `data-kind`; the
  pick button is `getByTestId("vote-up")` (the old `article.card-*` selectors
  are gone).
- UI-4 and UI-8: start a Board vote with the `startVote` action; read
  `board.vote` for the bar; reuse `VoteBar`.
