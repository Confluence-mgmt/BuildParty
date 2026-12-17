# 0016: playtest feedback and consent replies

Status: accepted (T-16). Later tasks that depend on it: T-21 (call-outs
reuse the consent reader), T-22 (real builds replace the dry play page).

## Decisions

1. **Consent: regex first, Haiku only for the unclear rest.** A reply to a
   yes or no question ("May I post this?", the playtest prompts) is read by
   `readConsent` (`server/agents/buddy/src/words.ts`). Clear yes and clear
   no never call a model. Questions, change requests, empty replies and
   replies over 120 characters are unsure without a model call. Everything
   else goes to `claude-haiku-5-5` (`consent.ts`), which answers yes, no or
   unsure with structured output, metered on the member's buddy cap.
2. **Code keeps the last word on a yes.** A model yes counts only when
   every word of the reply (lower case, straight apostrophes) is on a small
   allowlist of yes words and filler (`YES_WORDS`: works, good, go, on,
   then, post, sure, ok, I, guess, that, me...), at least one is a real yes
   word, and none is a hedge (but, if, later, keep, decide...). Anything
   else ("post it next week", "ok, Ana decides", "go away", "in theory") is
   unsure, and so is any reply with an emoji or symbol ("cool 👎"). Sarcasm
   ("oh great") is left to the model: a known limit. A model no always counts (it only holds a post back). The
   friend's text is escaped inside the prompt's tags.
3. **Unsure re-asks once in simpler words** ("Just say yes or no"), then
   the buddy falls back to T-12's re-ask showing the whole card. Without a
   model (or over the cap) the buddy behaves exactly as in T-12.
4. **Deliberate change from T-12.** T-12 re-asked on any reply that was not
   a bare yes phrase. With a model, plain agreement that carries its own
   yes word now posts: "I love it, post it", "sounds good to me", "I guess
   that works", "go on then". Still never posted (tested with an always-yes
   model): "you decide for me", "players will love it", "keep it", "post it
   tomorrow", "hang on", "let me ask Ana", "go ahead lol jk", and the rest
   of the table in `server/agents/buddy/tests/consent.test.ts`.

## Playtest and versions (part 2)

1. **A version is a git tag in the game's own repo.** Each game folder is
   its own git repo (made on the first playtest, `.godot/` ignored). A
   playtest commits whatever changed and tags it `bp-v<n>`; the build id is
   `<slug>-v<n>-<commit>`. A rollback (host only, client confirm plus
   `confirm: true` in the message, never while a playtest or build runs)
   first commits any work in progress, then reverts every commit after the
   tag as one new commit (`git revert --no-commit <tag>..HEAD`), falling
   back to restoring the tag's tree when the revert cannot apply. History
   is never rewritten, so a rollback can be rolled back.
2. **Notes live outside the game repo** (`<data>/playtests/<slug>.json`), so
   a rollback never rolls notes or history back. One note per friend per
   version: fun 1 to 5 (optional) and one change (optional; only shared
   after a yes to "OK to share it with the group?", or typed into the
   client's form, which is shared by sending it).
3. **Frozen versions are served locally** (`/play/<slug>--v<n>/`, a copy of
   the build's play page) behind `PreviewDeployer`. The T-04 Pages deploy
   needs CI secrets the party server does not have [follow-up].
4. **The Director's next sprint is checked code-side.** Opus
   (`claude-opus-5-5`) proposes clusters and 3 to 6 tasks; the answer is
   used only if every task has a known lane, 1 to 5 acceptance checks, no
   named IP, and links known notes. Otherwise a built-in keyword
   clustering (notes sharing a content word) writes the tasks and pads to 3
   with a core-loop, polish and controls task linked to the notes.
5. **Who steers.** The host, or the leader in leader mode (the same rule
   as every other phase move), starts and ends a playtest. Only the host
   rolls back. A rollback is refused while a build or a plan revision is
   running or a plan is approved and about to build; a next sprint that
   waits for approval is dropped by a rollback (its tasks retire as
   failed), because it was planned on the version rolled away from. The
   live play page goes back to that version's page, so the next freeze
   serves the right game.
6. **Old playtest notes.** A `playtest` message (protocol 1 or 2) before
   the game's first build is still only logged as a Board note; after it,
   it is the feedback form's answer to the current playtest.
7. **Same approval as the first plan.** `RealizeSession.nextSprint` posts the
   sprint as the next plan revision (tasks `r<rev>-F-0n` on the Board,
   `planApproved` reset), the party's rule approves it, the tasks go to the
   harness queue and a new build replaces the play link. A sent-back sprint
   is re-posted unchanged under a new revision [guess].
