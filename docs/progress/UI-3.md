## UI-3: Board + style vote (hidden, timed votes)

### Done

UI-3: Board canvas and style vote with hidden, timed vote sessions (M6 wave 2, hybrid UI spec rows 4 and 5). Server: `startVote`, `voteDone`, `revealVote`, `endVote`, `boardView` and `sessionView` in `packages/board`; per-member patches in the party room so no state patch shows another member's pick; ends on the timer, everyone done or the host's Reveal; tie rules unchanged; protocol 5 (`vote-done`, `vote-reveal`). Client: three frames (Game idea, World, Rules) of sticky cards in the poster's colour with agents on cards, the VoteSession bar ("Pick your N · timer · N of M done · I'm done"), swipe to pick on phone, a reveal that drops dots in seat colours and crowns the winner, and a style vote of three large style cards with "Describe your own". Feature page [board.md](../features/board.md), decision [0061c](../decisions/0061c-hidden-votes.md), [task](../tasks/UI-3-board-style-vote.md), screenshots in `docs/screenshots/UI-3/`.

### Notes for later tasks

- Cards are `[data-testid="card"]` with `data-card-id` and `data-kind`; the
  pick button is `getByTestId("vote-up")` (the old `article.card-*` selectors
  are gone).
- UI-4 and UI-8: start a Board vote with the `startVote` action; read
  `board.vote` for the bar; reuse `VoteBar`.

### Handoff (Dec 18)

- **State:** PR #107 (branch `claude/project-thread-o6ls36`), auto-merge (squash) on.
  Reviewer re-review: APPROVE. CI was fully green on dd1c6fe. After merging main
  (UI-6, T-20d, T-26e) at 19cfdc1, only `world-e2e` failed, in the call-out step
  ("Cy picked a critter within 6 tries"). This PR doesn't touch that code, and it
  passed on dd1c6fe. The handoff commit starts a fresh run.
- **Left:** get `ci` green and let auto-merge land it. If `world-e2e` fails the
  same way again, compare with main's own `world-e2e` after T-20d (#108): a red
  main means it isn't UI-3's failure.
- **Gotchas:** protocol 5 (4 is T-50's, PR 76: whichever merges second fixes the
  `cv` union). The real-server e2e realize loops match `REALIZE_VOTE` (Group vote
  or Pick a look), and each friend waits for the same question before voting.
  Reveal dots are `.vote-dot` (styles.css already has `.dot`).
- **Update 07:50:** CI went fully green on 0ec5a7b (world-e2e passed), but by
  then main had taken UI-4 (#119), T-15h (#115) and T-26c (#117), and the PR showed
  `dirty`. Merging main conflicts in 7 files: `packages/board/src/index.ts`,
  `server/app/src/room.ts`, `app/web/party/src/components/NowPanel.tsx`,
  `app/web/mock/server.ts` and the party/world/remix e2e specs. UI-4 added a
  ready-check and lanes on the same Board, room and NowPanel code. Keep both
  sides: UI-3's vote session and per-member `boardView` patches, and UI-4's
  ready-check. In the e2e realize loops, keep `REALIZE_VOTE` plus the
  wait-for-same-question fix, and add UI-4's "I'm in / Lock it in" step.
- **First step on resume:** `gh api repos/Confluence-mgmt/BuildParty/pulls/107`;
  if it shows `dirty`, merge main, run `make docs-fix`, and push.
- **Update Dec 19:** merged main (UI-4, T-50, T-94 and the rest). Kept both sides:
  protocol 5 accepts T-50's `via` and UI-4's `ready`/`lock-plan` (21 client
  message types), the room routes `lock-plan` and `vote-reveal`, the mock's stage
  is `questions` only while idle, and the e2e realize loops use `REALIZE_VOTE`
  with UI-4's "I'm in / Lock it in" step. T-94's new party-run loop in
  world.e2e.spec.ts got the same `REALIZE_VOTE` and wait-for-same-question fix
  (without it the hidden style vote would stall that loop). Local: packages,
  web unit (361) and mock Playwright (50/50), server/app 256/258 (the 2 misses are
  t26d-build-origin fake-Godot export tests, untouched by this PR, sandbox-only).
