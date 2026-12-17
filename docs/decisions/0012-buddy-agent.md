# 0012: Buddy agent

Status: accepted (T-12). Later tasks that depend on it: T-13 (Director reads
buddy cards), T-15 (wires the hub into the PartyRoom).

## Decisions

1. **Code decides, models word.** The buddy is a small state machine
   (`server/agents/buddy/src/buddy.ts`): greet, warm-up, interview, consent,
   editing, reaction, collect, idle. Models only phrase lines, route free
   text and write the pitch card. What is posted, and when, is never a model
   call. Without a model (or past the spend cap) every path still works on
   built-in wording, which is what CI runs.
2. **Consent is read without a model.** `readConsent` (`src/words.ts`) takes
   only a clear yes ("yes", "sure", "post it"...). "Yes but...", a no, or
   anything unclear posts nothing: the buddy asks what to change or asks
   again. A rejoin re-shows a pending draft; it never posts it.
   Edits never guess: without a model the card changes only on a rename to a
   real name or a new description in the friend's own words; a change request
   ("make it about dragons") needs the Sonnet rewrite, else the buddy asks for
   the new line in full. "undo" and "the original" restore earlier versions.
3. **Reactions are votes, words are cards.** A quick reaction to someone
   else's card ("love it", "not for me") is the friend's own vote and is cast
   directly. A worry or an add-on becomes an objection or idea card with
   a `card` link (protocol 2; `card:<id>` in v1 refs), and goes through "May I post this?".
4. **Leader mode.** A non-leader's buddy skips the pitch interview and
   collects add-ons (idea cards) and worries (objection cards) with
   a `member` link to the leader (`to:<leaderId>` in v1 refs). The leader's buddy runs the normal interview.
   [guess: worries as objection cards rather than idea cards, so the
   Director can tell them apart; objections are not votable in T-09.]
5. **Interview = T-06 ideate steps.** `FlowSession` from `server/flow` runs
   pitch, vibe (if stuck), genre, core loop, mechanics; the buddy stops when
   the flow reaches tone. The T-06 IP guard and scope cuts apply unchanged
   (so "co-op" pitches are still parked as Later; see follow-ups).
6. **Models.** `claude-haiku-5-5` (effort low) for greeting, small talk,
   routing (structured output) and one-line card summaries;
   `claude-sonnet-5-5` for the interview questions (T-06's `ClaudeModel`,
   metered) and the pitch card (structured output). The system prompt is
   `agents/buddy/AGENT.md`, cached.
7. **Spend cap per member**, default $0.50 [guess]. Costs come from each
   response's usage at list prices (`PRICES` in `src/model.ts`). Over the cap
   the buddy uses built-in wording; the friend is not told.
8. **Memory.** `BuddyRecord` = key notes (max 20) + last 12 turns + the
   conversation state, saved through `MemoryStore` after every call.
   `InMemoryStore` until T-15 gives it the party server's SQLite.
9. **Gateway.** `BuddyHub` implements T-10's `BuddyGateway`
   (`attach(link)`, `onMemberJoined`, `onChat`, `say`, `close`), copied
   locally because T-10 had not merged. Calls for one member run in order.
   Board events reach buddies through `hub.onBoardEvents(events)` and notices
   through `hub.onNotice(memberId | null, notice)`: T-10's `PartyLink` has no
   event feed, so T-15 calls these from the room's broadcast. Dispatch them
   after the action returns (not inside `act`), as the tests do.
