# UI-7: UX end to end re-record + journey for Mike

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-7.
Allowed protected paths: .github/workflows/
Rules: follow the M6 brief README "Rules for every UI task" and the hybrid UI spec v1.
Wave 3, after UI-2 to UI-6 (and UI-8). Runs alone. Fake models only, $0.

## Do

1. Re-run the party, world-e2e and remix-e2e suites on the new UI, with dry workers.
2. Add one "journey" Playwright script with 3 contexts (one phone-sized). It goes
   from landing, to the room code, to the lobby, buddy chips, Board vote and
   reveal, style vote, plan ready-check and lock in, build lanes, play and rate,
   live world with a toast, a save-point rewind, publish, and the gallery game page.
3. It produces a journey video plus a screenshot sheet: one image per step, at
   phone and desktop sizes. Save both to the PR, and copy them to the project
   files (`ui-redesign/journey-v1/`) for the coordinator.
4. A UX lint pass (axe plus tap size plus 360 px scroll) over every journey
   screen. Fix what fails.
5. List remaining rough edges in `docs/ux-backlog.md` (screen, issue,
   severity), so they can be picked up as later tasks.

## Done when

- `ci` is green.
- The journey video and screenshot sheet exist in the project files.
- PROGRESS.md marks M6 done (through `docs/progress/UI-7.md`).
