# UI-5: play, feedback, live world

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-5. Allowed protected paths: none.
Rules: follow the M6 brief README "Rules for every UI task" and the hybrid UI spec v1 (section 4, rows 8 and 9).
Wave 2, after UI-1. Runs in parallel with UI-2, UI-3 and UI-6.

Files you own:

- `PlaytestPanel` (play-first stage, fun card, save points)
- `WorldPanel`
- `WorldToast`
- `CalloutSheet` (UI only; keep T-21's capture and routing)
- the in-game HUD overlay in the shell (web side): `components/play/`, the shell's `playing` mode

Additive server and protocol changes this task may make (no other server change):

- an optional `tags` field on the `playtest` message, stored on the note and read by the Director's next sprint;
- optional `by` and `what` on each session version (who froze it, what changed since the last one), so save points can say "v3 · Jumps higher · Ana · 8 min ago".

## Do

1. **Play-first stage.** The game is the stage, with a big Play button in the centre. After a session, a bottom card asks "How fun? 1 to 5" with tag chips (too hard, too easy, confusing, more!) and "Say more", which hands off to the buddy. This feeds the T-16 feedback data with no server change beyond the optional tags field.
2. **SavePointTimeline.** Show "v3 · what changed · who · when · Rewind here", built from the version history (T-16, T-20). Rewind asks for a confirmation that names what will change, then uses the existing rollback. Verify whether "Rewinding is free and keeps everyone's notes" is true, and only show that line if it is.
3. **Live world.**
   - Full-bleed game with a thin HUD: friends' avatars in their colours, plus who's building now.
   - Toasts in the requester's colour, such as "Ana's buddy made jumps higher · v4 · Undo", lasting 4 s. Undo uses rollback.
   - The call-out sheet becomes a bottom Sheet with big chips.
   - The phase bar collapses to a "Back to party" pill.
   - The play frame follows T-26d: a sandboxed iframe (`allow-scripts allow-pointer-lock`), world settings in the URL fragment.

## Acceptance checks (tests first)

- Playwright (`tests/e2e/play.spec.ts`, mock server): rate a session (fun + tags), rewind to a save point through the confirmation, and see a world toast whose Undo opens the rewind confirmation and rolls back.
- Unit: fun card sends `tags`; save point labels from `by`/`what`; rewind confirmation names the versions undone; toast text, colour and 4 s hide; HUD shows avatars and who is building; call-out sheet is a bottom Sheet.
- Server: `tags` stored on the note and passed to the sprint; versions carry `by` and `what`; protocol accepts both, and old messages still parse.
- Screenshots at 390x844 and 1440x900, before and after, in the PR. Axe, 48 px taps and no horizontal scroll at 360 px on the play stage.
- `ci` green with world-e2e and remix-e2e passing (selectors moved to `data-testid`).

## Out of scope

- Other screens (UI-2, UI-3, UI-4, UI-6), usage wording (T-48), the lane Kanban (UI-4).
- A per-change undo in the merge queue: Undo rewinds to the latest save point.
