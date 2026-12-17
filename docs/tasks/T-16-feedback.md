# T-16: playtest feedback loop and version rollback

- Wave: M2 wave 5 (alone) · Depends on: T-15 · Milestone: M2
- Allowed protected paths: none

## Goal

The spec's "Play together" step: the host hits Playtest, everyone plays the
frozen version, buddies ask each friend one or two quick questions, and the
Director turns the notes into the next sprint. Any version can be rolled
back to.

## Files

- `server/agents/feedback/` (new): playtest session, versions (git tag plus
  build id), notes per version, the Director's clustering into next-sprint
  tasks, rollback
- `server/agents/buddy/` (consent classifier), `server/agents/producer/`
  (a next-sprint plan through the same approval flow)
- `server/app/` (wiring), `app/web/` (playtest screens, version history),
  `Makefile` (`feedback-test`), `deploy/build-app.sh`
- `packages/protocol` (additive: new messages, version 3), `docs/protocol.md`
- `docs/decisions/0016-playtest-feedback.md`, `docs/PROGRESS.md`

## Do

1. Playtest action: freeze the current game as a version (git tag plus
   build id); export to web and deploy a preview (T-04; fall back to a local
   serve); broadcast the link and a "playtest started" notice.
2. After a timer (host-set, default 5 min) or when the host taps End, each
   buddy asks its friend "Fun 1 to 5?" and "One thing to change?", accepting
   free text. Notes are stored per version.
3. Director: cluster the notes, then propose 3 to 6 tasks for the next sprint
   (lane, acceptance checks), each linked to the notes that caused it. The
   group approves them with the same approvePlan flow (T-14). Approved tasks
   go to the harness queue.
4. Version history: a list of versions with their play links and average fun
   score. Roll back a game to any version (git revert to tag) behind a
   host-only confirm.
5. Consent replies: route unclear yes or no answers (to "May I post this?"
   and to playtest prompts) to a claude-haiku-5-5 classifier returning yes,
   no or unsure. On unsure, re-ask once in simpler words. Keep the regex only
   as a fast path for clear answers. Mock it in tests, with cases like "sure
   why not", "eh not really", "wait".

## Acceptance checks (each becomes a test or CI step, written first)

- Consent: clear replies never call the model; "eh not really" is a no and
  "I guess that works" a yes from the (mocked) classifier; unsure re-asks
  once in simpler words; a hedged model yes never posts.
- Mocked scenario: 3 friends with mixed scores lead to clustered tasks, then
  approval, then queued tasks.
- Rollback test: a game rolled back to a tag has that tag's files, as a new
  commit (history kept); only the host can roll back, and only with confirm.
- Playwright: the Playtest button through the feedback prompts.
- `ci` green. PROGRESS.md updated; T-16 done. Next up: M3 live world.

## Out of scope

Real Godot builds for parties (M3, T-22; builds stay dry), Cloudflare Pages
deploys from the party server (the local serve is the preview until the
server runs with Pages credentials), live-world call-outs (T-21).
