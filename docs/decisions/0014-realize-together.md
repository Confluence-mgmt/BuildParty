# 0014: Realize together

Status: accepted (T-14). Later tasks that depend on it: T-15 (wires
`RealizeSession` into the PartyRoom and the web client), T-16 (feedback on a
built game), M3 (style frame images).

## Decisions

1. **Code decides, models write.** `RealizeSession`
   (`server/agents/producer/src/realize.ts`) runs the votes, lanes and
   approval. The Art Director (Sonnet) only writes style options and the
   Producer (Opus) only writes lanes and tasks; both outputs are checked
   (named IP, sizes, palette, lane and task counts, dependencies) and fall
   back to built-in options or the rule-based split. CI runs without models.
2. **Questions are T-06's.** `FlowSession` from `server/flow` asks the
   realize steps (kit, camera and controls, art style, audio mood, players,
   target); the picked idea is fed to its ideate steps first, so its IP guard
   and scope cuts apply unchanged. Players stays 1 until the party layer
   ships online play (T-06's rule; see follow-ups).
3. **Votes.** Every question goes to everyone with the recommended answer
   already picked. It settles when every connected member has voted, when the
   host (or the leader) locks it, or at the deadline (default 60 s; T-15
   calls `tick()`), where everyone who has not voted counts as the default.
   Most votes wins; ties go to the recommended answer, then the leader
   (leader mode), then the host, then the earliest vote. [guess: the spec
   only says "a timeout takes the default".]
4. **Style.** The Art Director's three options replace T-06's art question
   options (ids `s1`..`s3`, first recommended). Each builds on a T-06 preset
   for the kit's dimension. A friend's own words can win; they get the
   nearest preset's palette and rules. The winner becomes `style-bible.md`
   in T-06's format. Style frames: `StyleFrameProvider` with the
   `NoStyleFrames` stub.
5. **Lanes.** 3 to 6. Rules: player, world, mechanics, art, audio, from T-06's
   own tasks. Owners are proposed from what friends said they like (turns in
   join order, best match first) and claimed on the Board for them; friends
   claim and release with packages/board `claimLane` / `releaseLane`; a lane
   another member owns is a `lane-conflict` with a plain message naming the
   owner and the free lanes. Unowned lanes stay with `director`. A friend who
   leaves gives their lanes to the Director (packages/board `leave`) and the
   group is told.
6. **Plan.** T-06's `plan.json` plus `revision`, `lanes` and a `laneId` per
   task. The schema extends `server/flow/schema/plan.schema.json` in code, so
   T-06's limits (3 to 12 tasks, ids `P-NN`) still hold. Board task ids are
   `P-01` in revision 1 and `r<n>-P-01` after.
7. **Approval by mode.** everyone: more than half of the members; leader:
   the leader or the host; inspire: the host. The Board's `approvePlan` only
   accepts the host or leader, so a majority approval runs it as the host.
   A rejection carries when the host or leader sends it, or (everyone mode)
   when more than half reject; otherwise it is passed to the host as a worry.
   A carried rejection retires the open tasks of that revision (`failed`: the
   Board cannot delete tasks) [guess] and the Producer writes the next
   revision; claimed lanes keep their owners. While it is written, approvals and
   rejections are refused. A lane the new revision drops stays on the Board
   with its owner but has no tasks (the Board cannot delete lanes) [guess].
8. **Harness handoff.** `HarnessAdapter` queues every task of the approved
   plan with a `lane:<id>` status line per lane, then runs one harness call
   per task in plan order: Board task `doing`, then `done` with all three
   gates passed, or `failed` with the gate that stopped it; a task whose
   dependency failed is skipped and stays `todo`. `cliHarnessRunner` runs
   `server/harness/bin/harness.mjs` (`--fake` is the $0 dry run); T-15 should
   pass a runner built on the T-07 gates (as `server/e2e` does).
9. **Spend.** One `SpendMeter` per party, $1 by default [guess]; past it the
   built-in path takes over. Prices: Sonnet $2/$10, Opus $4/$20 per million
   tokens.
