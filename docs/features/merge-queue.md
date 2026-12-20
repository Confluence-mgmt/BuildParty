# Merge queue and lane disagreements

Many lanes build at once, but there is one live game. The merge queue
(`server/mergequeue`, T-23) is the only writer of the live game folder. This
page covers how it settles **lane disagreements** (T-51): two lanes changed
the same lines.

## What it does

The spec rule (Edge cases, "Two friends ask for opposite changes"): the lane
owner wins inside their own lane; across lanes the Director asks both owners,
then the leader or a vote decides.

0. **Plan vs a friend's ask (T-94).** When one side is the plan's own task
   and the other a friend's call-out or request, nobody disagrees: both are
   wanted, so the later change is redone on top of the live one (`rework`)
   and nobody is asked (one rerun, the queue's default; a plan task that
   merges again during it can still fail that rerun). Only two people's asks
   go to the owners. Test:
   `server/mergequeue/tests/disagreements.test.ts` ("T-94: ...").
   **T-96:** when every moved file was last written by another lane's
   change of the other kind (a plan task vs a friend's ask, either way
   round), the queue first tries a line-based three-way merge (`merge3`)
   of each moved file. If they all touch separate lines it merges the
   later change on top (log line "merged on top of ...") and gates the
   result with the queue's own re-check only (the engine parses what
   changed, as for any rebased batch; no new playtest or reviewer run).
   Overlapping lines, binary files, files either side created or deleted,
   and any change with another kind of mover (same lane, friend vs friend,
   a Board claim) keep the rules above and below unchanged. Measured
   cause: platformer check runs 3 and 4 (docs/progress/T-96.md), where a
   plan task had changed the level file and each redo cost a new worker
   run (4-6 min) that outlasted the friend's wait. Tests: "T-96: a
   call-out whose files a plan task changed elsewhere merges on top" and
   "T-96: merge on top only for plan-vs-friend files ...".
1. **Clean merge.** If the two changes touch the same file in separate
   places, the Director merges them and nobody is asked.
2. **Pause.** Otherwise the waiting change stops, and so does any later
   change that touches the same files (both sides wait). The rest of the
   queue keeps merging.
3. **Conflict card.** The Director posts a card on the Board in plain words:
   "Ben wants "Slower hero", Ana wants "Faster hero". Both change
   scripts/player.gd." It shows each side's demo frame when there is one,
   and marks the Director's pick with a one-line reason.
4. **Owners first.** Each owner's buddy asks its friend: yours, theirs,
   either (or the Director's merged version, when it offers one). If they
   agree, or one doesn't mind, that version is kept. If neither minds, the
   Director's pick applies, undoable (T-51c). A side with no owner (a
   Board-claim lane with no lane owner, or the Director's own lane) is not
   asked and is never counted as agreeing: the other owner's "mine" goes to
   the leader or a vote (T-51c). An owner who gives way to it decides.
5. **Then the party's mode.** Leader mode: the leader decides (when the
   leader is one of the owners, their answer stands). Everyone mode, and
   inspire mode: a quick group vote among the members. A tie or an empty vote
   takes the Director's pick, recorded `by: director` and undoable (T-51c).
6. **Timeout.** A host setting, 3 minutes by default. When nobody has decided
   by then, the Director's pick applies. It is announced on the Board and
   undone with one tap.
7. **Nothing is lost.** The losing version is parked, never deleted. Its
   owner's buddy offers to rework it as a new task. Undoing a decision
   brings the parked version back through the rebase and the gates, and
   parks the version it replaces. A parked version remembers what it
   expects to replace, so if a friend changed the same file after the
   decision, the undo merges with that change or opens a new case; it never
   overwrites it. A decision counts as undone only once the restored
   version is live, so a failed undo can be tapped again. Only the
   Director's picks (timeout, a tie, no votes, nobody minded, no leader or
   vote set up, the leader didn't pick) have an Undo; a
   decision by the owners, the leader or a vote does not. Restoring a
   version the game already has is refused (for example before the
   decision's winner is live).
8. **Recorded.** Every decision (clean merges too) is a `DecisionRecord`:
   who decided, why, every answer and vote, what was parked. It goes to the
   task history for the recipe page.

The old T-23 rule, "when the owners disagree the live version wins", is gone.
A change can only leave the queue as `conflict-lost` with a decision id and a
parked id. A resolver that returns "keep live" with no record sends the change
back to its worker instead.

## How it works

| Piece | File |
|---|---|
| The decision flow, the card view, undo | `server/mergequeue/src/director.ts` (`DirectorResolver`) |
| The parking lot (optional folder, survives a restart) | `server/mergequeue/src/parking.ts` (`ParkingLot`) |
| Pausing both sides, `restore()` for undo and recovery, `conflict-lost` with ids | `server/mergequeue/src/queue.ts` (`MergeQueue`) |
| The Director's pick (Opus, may write a merged version) | `server/agents/director/src/conflict.ts` (`ClaudeConflictRecommender`) |
| The Director's rules for it | `agents/director/AGENT.md`, "Lane disagreements" |
| The Board's conflict card | `app/web/party/src/components/ConflictCard.tsx` |

Wiring a party (the hooks `DirectorResolver` takes):

```ts
const director = new DirectorResolver({
  ask: (ownerId, q) => buddyOf(ownerId).askConflict(q),          // "mine" | "theirs" | "either" | "merged"
  party: () => ({ mode: board.party.mode, leaderId: board.party.leaderId, members, timeoutMs: hostSetting }),
  leaderPick: (leaderId, q) => buddyOf(leaderId).pickVersion(q),  // or the card's buttons
  vote: (q, voters) => boardVoteSession(q, voters),               // UI-3 hidden votes when merged
  recommender: new ClaudeConflictRecommender(meter),
  frames: (c) => demoFrames(c),                                   // T-08c demo frames, optional
  name: (id) => memberName(board, id),
  card: (view) => postConflictCard(view),                         // same id updates the card
  history: (record) => taskHistory.add(record),
  offerRework: (ownerId, parked) => buddyOf(ownerId).offerRework(parked),
  parking: new ParkingLot(join(dataDir, "parked", partyId)),
});
// Undo button: await director.undo(decisionId, (p) => queue.restore(p))
// Rework offer accepted: queue.restore(director.parking.recover(parkedId, "rework"))
```

### In a live party (T-51b)

Since T-51b every party runs these rules. `server/app/src/conflicts.ts`
(`PartyConflicts`) is the party's `DirectorResolver`; `PartyAgents`
(`server/app/src/agents.ts`) makes one per party and hands it to the game's
merge queue (`queuedRunner({ director })` in `server/app/src/queue.ts`; the
queue outlives a party's agents, so it always asks the newest owner party's
Director).

1. **The card.** The Director's view goes to every friend as the session's
   `conflicts` (protocol `ConflictCard`): who wants what, each side's changed
   lines (`lines`) and the lines both started from (`before`) as the before
   and after, the options (the Director's merged version as a third one when
   it offers it), its pick and reason, the countdown (`deadlineAt`), who may
   pick now (`waitingFor`) and who already has (`answered`). The Board shows
   it on top (`ConflictsPanel` + `ConflictCard`), phone first: sides stack,
   48 px buttons, no sideways scroll.
2. **Owners.** Each owner's own buddy asks them in chat. They answer on the
   card (`conflict-pick`: change, live, merged, either) or in chat ("mine",
   "theirs", "either", "mix", or a friend's name). An owner who left counts
   as "either".
3. **Leader mode.** The leader's buddy asks; only the leader can pick.
4. **Everyone and inspire mode.** A quick vote on the card. Picks stay hidden
   until the decision (the card only says how many voted); a voter may change
   their vote; it closes when every member has voted, after 60 s, or 1 s
   before the timeout, whichever is first.
5. **Timeout** (`BP_CONFLICT_TIMEOUT_MS`, default 3 min; `AgentDeps.conflicts`
   in tests): the Director's pick applies, a Board notice says "One tap
   undoes it", and the card shows Undo. Either owner, the host or (in
   leader mode) the leader may tap it; a second tap while an undo runs is
   told it is already on its way (`conflict-undo`): the parked version goes back through
   the game's queue (`queue.restore`, rebased and gated, then T-20's live
   patch).
6. **Apply.** The queue applies the decision (writes the kept version, puts
   it live, the Board's queue line says so); nothing in `conflicts.ts` writes
   the game folder. A decision that keeps the waiting change (or a merge) is
   final only once that change is live (`DirectorResolver` `untilLive`,
   `ConflictResolver.settled(decisionId, how)`, called by the queue once per
   decision): only then the history line, the notice, Undo and the loser's
   rework offer (an Undo tap before that is told to wait). If the kept
   change fails its gates or the world refuses it (`failed`), the record
   says so, the card says the game kept what it had, the live side's parked
   copy is marked back, and the failed change is parked and offered to its
   own owner as a rework. If it leaves another way (`withdrawn`: a newer
   change for the task, back to its worker, decided again, or the queue
   stopped waiting) the record says it was set aside and nobody is offered a
   rework (spot-check of PR 77).
7. **Rework.** The losing owner's buddy offers to rework the parked version:
   a call-out from that owner ("Rework my version ..."), so the buddy asks
   yes or no and a yes makes a lane task (T-21's path).
8. **History.** Every decision (and its undo) is a line in the party's
   `conflicts/<partyId>/decisions.jsonl` next to its parking lot
   (`conflicts/<partyId>/parked/`, survives a restart);
   `PartyConflicts.decisions()` reads it back.
9. **The Director's pick** is Opus (`ClaudeConflictRecommender`) when the
   party runs live models, on the party's usage meter (`partyScoped`, 3% of
   the party's usage, at least $0.50). Fake and no-model parties keep the
   live version.

### Edge cases (T-51c)

1. **Every default pick is undoable.** Whenever the Director's pick applies
   because nobody decided (no votes, a tie, nobody minded, a timeout), the
   record says `by: director` (`timeout` for a timeout), its `why` says the
   Director's pick applied, and `undoable: true`.
2. **No owner, no consent.** `ask()` returns `unowned` for a side with no
   owner or owner `director`; that side never counts as "either".
3. **Restart.** `decisions.jsonl` is also the case journal: `case-open`
   (the card, once), `case-decided` (pick, by, why) and `case-closed`
   lines next to the decision records (each record now has its `cardId`).
   Each open case's files (`ConflictCase`, plus the Director's merged
   version) are saved under `conflicts/<party>/parked/cases/<cardId>.json`
   (`ParkingLot.saveCase`), and dropped once its decision has nothing left
   to undo. A new `PartyConflicts` reloads the journal:
   - undoable decisions (not undone, not failed, newest 20) come back with
     `DirectorResolver.adopt`: Undo works, the decided card is shown again,
     and the undo still parks the version it replaces;
   - open cases wait until the Board is attached (`PartyAgents.attach`
     calls `conflicts.resume()`), then reopen on the same card and deadline
     (`DirectorResolver.resume`): the owners are asked again with only the
     time that was left, or, when the deadline passed while the party was
     down, the Director's pick applies at once with nobody asked;
   - a decision made but not yet live is finished as decided (nobody asked
     again) and its kept change goes through the game's queue
     (`queue.restore`, based on what was live when the case opened). The
     game's queue is made on the party's first build after a restart, so it
     waits for it (`queueWaitMs`, default 10 min, polled each second). Live
     makes it final. Losing a new case leaves it to that case. Anything else
     (refused, sent back to a worker that no longer exists, replaced, no
     queue in time) records it as failed and parks the change for its owner
     with one rework offer;
   - a case whose saved files are gone is closed in the journal and logged;
   - only undoable decisions among the newest 20 records come back. When a
     decision's Undo is dropped in memory (older than the party's last 20)
     its record is rewritten with `undoable: false`, so a restart never
     brings it back; saved case files outside the window are dropped. After
     a restart the in-memory count starts again from the adopted ones, so a
     reloaded decision may keep its Undo a little longer than it would have.
   - a party recreated in the same process (its room was disposed and made
     again) on the same folder does not reopen a case the closed party
     still runs: an in-process registry per folder marks it, and the late
     decision's Undo is handed to the new party. Two parking lots on one
     folder never reuse a parked id and read each other's new entries.
     The recreated room takes the case over (spot-check of PR 89, gap C):
     the closed party keeps its open questions (never answered for anyone)
     and speaks through the new room's hooks, so the new room's session
     shows the card, its picks, chat answers, Undo and member departures
     reach it, and the notice, the rework offer and the decided card go to
     the new room. With no new room the case ends on its timeout.
4. **The queue gives up: nothing is offered.** The queue passes an
   `AbortSignal` to `resolve()` and aborts it when it stops waiting (its own
   timeout) or the change leaves the queue. The case closes at once; its
   record is withdrawn ("set aside before going live"), with no notice and
   no rework offer, because the queue already sent the change back to its
   worker (T-51b follow-up 6). And a decision makes at most one rework
   offer, whatever path makes it.
5. **A corrupt parking file** (a torn write) is moved aside as
   `<name>.corrupt-<time>` and logged; the lot loads the rest and the
   resolver keeps working. A corrupt saved case is skipped the same way.
6. **Closing a party never holds the process with its own timers.**
   Closing the party's agents drops every question and unrefs every open
   case's deadline, prep and vote timers (`DirectorResolver.detach`,
   `refTimers()`). An open case still ends on its timeout while the process
   lives, because the game's queue outlives a party's agents and waits for
   it (T-51b). The queue's own wait for the Director (at least 15 min) stays
   ref'd until `games.close`; a signal stop exits through `process.exit`
   (`server/app/src/boot.ts`), and the next start reopens the case from its
   `case-open` line. Tested in a child process with an open 60 s case
   opened by the resolver.

7. **Spot-check of PR 89, small gaps.** A member who leaves mid-vote takes
   their vote with them (gap A), and the leader and members are read again
   when the owners can't decide; with two open clashes a chat answer goes
   to the newest question (gap B); the timeout notice says "One tap undoes
   it" once.

## How to test it

- `make mergequeue-test`: `tests/disagreements.test.ts` (owners agree, leader
  decides, leader is an owner, everyone votes with a merged third option,
  tied vote, timeout plus one-tap undo, clean merge, parked and recovered
  after a restart, no drop without a record, both sides pause), plus the
  4-lane simulation (`tests/lanes.test.ts`) which now checks the decision
  record and the parked loser.
- `make director-test`: `tests/conflict.test.ts` (the prompt, guardrails on
  the merged version).
- `make web-test`: `tests/unit/conflict.test.tsx` (the card: owners, then
  leader, then vote; countdown; Undo).
- `make producer-test`: the spec's edge-case row test (leader mode).
- `make app-test`: `server/app/tests/conflicts.test.ts` (T-51b): three friends
  on the real party server, real merge queue, scripted lanes on the same line:
  the card reaches both owners and the third friend; owners agree (one on the
  card, one in chat); leader mode; everyone-mode vote with hidden picks;
  timeout, then Undo by an owner (and refused for a non-owner); the loser
  parked and offered as a rework task; all three Boards show the same live
  version; every server message fits the protocol.
- `make web-test`: `tests/unit/conflict.test.tsx` (lines, `waitingFor`, the
  panel's messages) and Playwright `tests/e2e/conflict.spec.ts` (the card at
  360 px against the mock server: fits, 48 px buttons, one-tap picks;
  screenshots in `docs/screenshots/T-51b/`).

- T-51c: `server/mergequeue/tests/edge-cases.test.ts` (P2 nobody votes, a
  tie and nobody minded are undoable Director picks and Undo brings the
  other version back; an ownerless Board-claim lane goes to the leader, a
  vote or an undoable Director pick; a late "keep live" after the queue gave
  up offers nothing, with and without `untilLive`; one offer per decision;
  P4 resume with the time left and at once when it passed; adopt then
  undo after a restart with the real queue; a pending decision finished
  without asking; corrupt parking and case files) and
  `server/app/tests/conflicts-restart.test.ts` (restart a party mid-case and
  after a decision on a copy of its folder; a kept change not yet live goes
  through the queue; lost case files and torn journal lines; no timer of the
  party's own holding the process after close; no double decision in a recreated room; closed parties
  leave the registry; PR 89 spot-check gaps A, B, C and the doubled
  notice).

All mocked. No live model run.

## Limits

- The Director's pick and the demo frames get a short window first (a
  quarter of the timeout, at most 30 s, `prepMs`). If they are late the pick
  is "keep live" with no merged option, and the owners get the rest.
- When a case closes, `ask`, `leaderPick` and `vote` get an aborted
  `AbortSignal`, so buddies can stop asking and the vote can close.
- The queue waits for a case at least the resolver's timeout plus a minute
  (`maxDecisionMs`), and at least `directorTimeoutMs` (15 min).
- A clash with two or more other lanes at once is not put to a vote: the
  change goes back to its worker on top of all of them (T-23 rule).
- A merged version from the Director is only offered for text files under
  12,000 characters, and it goes through every gate like any change.
- Votes are counted per member; a vote from someone outside the party is
  ignored.
- Live party (T-51b): no demo frames yet; the card shows each side's changed
  lines instead (`frames` is the hook for T-08c's demo frames).
- The recipe page does not read the decision history yet (it is in the
  party's data folder, not in the game's `.buildparty/`, because the merge
  queue is the game folder's only writer).
- The rework offer is a call-out, so it routes like one (usually the
  Director's call-out lane, not the losing owner's lane) and works from the
  owner's words, not the parked files.
- The timeout is a server setting, not yet a host control in the app.
- Since T-51c Undo survives a restart (see Edge cases). A party keeps its
  last 20 decisions in memory, and reloads at most 20; older ones can't be
  undone. Owners' answers given before a restart are not kept: a reopened
  case asks again (with the time that was left).
- A withdrawn decision in the T-51 default mode (no `untilLive`, not used by
  parties) that kept the live version was already announced; only the
  party's `untilLive` mode and the queue's abort signal avoid that.
- The parking lot keeps every parked version's files in memory for the
  life of the party (and on disk); a very long party grows by one or two
  parked versions per real clash.
- When the party's agents close (server shutdown), open cases are not
  decided for anyone: questions are dropped and the case ends on its
  timeout (the Director's pick, undoable) or with the shutdown.
- Chat answers are short whole replies only ("mine", "keep theirs", "either
  is fine", "the mix", "Ana's"); a question or a longer line goes to the
  buddy, and votes are card-only, so ordinary chat never decides a clash.
- A case that fails after its card is up (a disk error) closes the card with
  a notice; the change goes back to its worker.
- `conflicts.test.ts` checks that all three Boards show the same live
  version; the patch reaching running Godot clients is covered by the world
  e2e (`server/app/tests/world-e2e`), not here (no Godot in this test).
- The conflict messages are additive inside protocol version 3 (no bump, so
  it does not clash with T-50's version 4).

## Borrowed from

- The card (T-51b): file claims and who-owns-what from Summer Engine's
  Board; hidden votes with a shared countdown and a reveal from Figma and
  FigJam's voting sessions; "yours, theirs, or both" with both sides' lines
  next to each other from git merge-conflict tools such as GitHub's web
  conflict resolver and VS Code's merge editor ("Accept current / incoming /
  both").

- The three-way, separate-hunks merge is T-23's `merge3` (line LCS).
- T-51c restart: an event-sourced, append-only log replayed at startup (as
  in Kafka's log and event-sourcing practice, and the JSONL run logs used by
  Genex and OpenGame), last record per id wins, a torn last line skipped.
- T-51c no-quorum and tie handling: [Loomio](https://www.loomio.com/docs/en/user_manual/polls/intro_to_decisions)
  polls ([quorum](https://www.loomio.com/docs/en/user_manual/changelog/2025-09-22_poll_quorum))
  and Discourse polls close on a timer, and an empty or tied result is not
  a decision by the group: a facilitator states the outcome, which can be
  revisited. Here the Director is that facilitator and Undo is the
  revisit.
- T-51c moving a corrupt file aside rather than failing or deleting: no
  borrowed source; justified in decision 0051c (a torn file may still hold
  a friend's work, and throwing would stop the party's resolver).
- "Owners, then leader or vote" is the spec's rule; the vote reuses the
  Board's vote session rather than a new mechanism.
- Parking instead of discarding follows how merge queues such as GitHub's
  and Mergify's handle a failed or conflicting entry: it is removed from the
  queue, the branch is kept, and its author is told.

## Decision

`docs/decisions/0051-lane-disagreements.md`, `0051b-live-conflicts.md`,
`0051c-conflict-edge-cases.md`.
