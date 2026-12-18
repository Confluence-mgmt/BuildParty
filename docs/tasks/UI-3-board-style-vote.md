# UI-3: Board + style vote (hidden, timed votes)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-3. Allowed protected paths: none.
Rules: follow /mnt/project-files/build-process/m6-ui/README.md "Rules for every UI task" and the hybrid spec /mnt/project-files/ui-redesign/hybrid-ui-spec.md.
Wave 2, after UI-1. Runs in parallel with UI-2, UI-5 and UI-6.

Files you own:

- BoardPanel and the style-vote screen
- the vote-session logic in packages/board (additive)
- the PartyRoom vote messages (additive protocol, version bump)
- the director's tally hook, if the session end changes how a winner is picked (keep the tie rules)

## Do (spec section 4, rows 4 and 5)

1. **Server vote sessions.**
   - startVote(kind, options, perPersonVotes, seconds): options are cards or style frames.
   - Votes stay hidden from everyone, including the sender's own buddy narration, until the timer ends, everyone taps "I'm done", or the host taps Reveal.
   - Clients see only counts done, not choices.
   - After the reveal, the tally follows the existing per-mode tie rules (T-09 and T-13).
   - Every party mode works.
2. **Board canvas.**
   - StickyCards in the poster's colour, in 3 starter frames: Game idea, World, Rules.
   - When an agent is working on a card, it shows as an avatar on the card with a one-line status.
   - On phone, the canvas becomes a vertical stack with swipe to vote.
3. **VoteSession bar.** It reads "Pick your 3 · timer · N of M done · I'm done". The reveal animates dots onto the cards and gives the winner a crown, and respects reduced motion.
4. **Style vote.** 3 large style cards showing the T-25 frames of our game in each style, using the same VoteSession. "Describe your own" sits underneath as a link.

## Done when

- `ci` is green.
- Server tests:
  - votes are hidden until reveal (a client can't read another member's choice from state patches);
  - all three end conditions work;
  - the tie rules are unchanged.
- Playwright: 3 contexts vote, then reveal, then a winner is shown.
- Screenshots are in the PR. PROGRESS.md marks UI-3 done.

## Notes from the worker (added when the task started)

- Progress goes in `docs/progress/UI-3.md` (rule 8); "PROGRESS.md marks UI-3 done" means that file says so.
- Protocol: version 5 (T-50's open PR takes 4); every older client message stays valid.
- Out of scope: the remix review's per-change votes and the other realize questions keep their open votes (no vote session); UI-4 owns the plan and build lanes on the Board.
