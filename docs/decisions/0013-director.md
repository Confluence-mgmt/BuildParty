# 0013: Director agent and group modes (T-13)

- Status: accepted
- Date: 2026-12-17
- Task: T-13 (M2 wave 3)

## Context

The ideate phase needs one agent that turns several friends' pitches into
one game, in three group modes (everyone pitches, one leader, inspire us),
writes the group's GameSoul.md and moves the party on. The Board rules
(T-09), the party server (T-10) and the buddies (T-12) already exist.

## Decisions

1. **Event driven, state from the Board.** The Director re-derives what to do
   from the Board on every event; its own state is only the stage, the open
   vote and the leader's base. A mode switch restarts the stage machine on the
   same cards and votes; nothing is deleted. On a server restart (T-15) a new
   Director picks up from the Board in the same way (a vote in progress
   restarts its timer).
2. **Board actions only.** `addCard`, `mergeCards`, `tally`, `pushStatus` and
   `startPhase`, through T-10's `PartyLink.act`. The Director moves the party
   to realize on the host's behalf (`actorId` = host), since the Board only
   lets the host or leader steer.
3. **Notes are cards.** Overlap and conflict lines are `idea` cards by
   `director` with `card` links (`card:<id>` refs before protocol 2), so the web client shows them and buddies
   relay them. They are not vote candidates.
4. **Leader mode uses votes for decisions.** The leader's +1 takes a
   suggestion, -1 passes, whatever the others vote. Objections cannot be voted
   on (Board rule), so each one gets a `director` fix card ("Answer Bo's
   worry") the leader votes on. The review waits until every other connected
   member has had a say (a card, or a vote on the base) [guess], or the wait
   runs out, or the host or leader skips.
5. **Vibe chips are `idea` cards** (a `vibe` link; `vibe:<id>` refs before protocol 2), counted with the
   Board's `score` and the same tie rule as a round-2 tally (host's +1, then
   board order), because `tally` only counts pitch and merged cards. The four
   vibes are T-06's stuck-player vibes.
6. **GameSoul through T-06.** The winner becomes the answers the solo flow
   would have collected (genre from the cards, kit from the kit list, add-on
   ideas as mechanics, then the genre's), then T-06's `buildOutputs` and
   `writeOutputs`: one schema, one IP scrub, one writer. The style bible and
   plan.json come along; T-14 may replace the plan.
7. **Guardrails.** At most 3 mechanics (extra add-ons go to Later); T-06's
   IP guard on the winner, the slug and every model answer; T-06's scope
   check (`trimCreep`) parks creep in Later. In a party, "with friends" is
   parked as "Play it together online (the live world, M3)": the GameSoul
   schema is still one player.
8. **Models.** Opus (`claude-opus-5-5`) for merging, inspire pitches, fold-in
   and (through T-06's brief model) the GameSoul polish. Every answer is
   checked; a bad or missing answer falls back to the built-in, deterministic
   logic, which is also what CI runs. Spend is metered per party, default cap
   $1 [guess].
9. **Waits.** Pitches 5 minutes, votes 3, leader review 5 [guess]; the host
   (or leader) can skip. A vote with no votes when the wait runs out goes to
   the first card [guess, so ideate always ends]; no pitches at all keeps
   waiting rather than invent a game.

## Consequences

- T-15 wires `Director` into the room: `attach(link)`, `onBoardEvents` after
  every accepted action (dispatch after `act` returns), a host "skip" message,
  and `onDone` to the Producer (T-14).
- `party.gameSlug` is not set: no Board action sets it. A small Board PR could
  add one; until then `onDone` carries the slug.
