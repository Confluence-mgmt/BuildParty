# UI-1: design system + Party Room shell

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-1. Allowed protected paths: none.
Rules: follow the M6 brief README "Rules for every UI task" and the hybrid UI spec v1.
Wave 1. Runs alongside T-47 and T-48.

Files you own:

- app/web/party/src/styles.css (the :root tokens and base styles)
- app/web/party/src/components/ui/ (new)
- app/web/party/src/shell/ (new: app shell and layout)
- the /dev/ui gallery route
- self-hosted fonts under app/web/party/public/fonts/

Files to stay out of:

- the T-48 files: usage meter, plan approval, cost preview, the strings check, UsageNote
- the screen components (UI-2 to UI-6)

## Do

1. Replace the tokens with spec section 2 (colours, p1 to p6 seat colours, fonts, type scale, spacing, radii, tap sizes, shadow, motion). Self-host Fredoka and Inter after checking their licences (both OFL) and listing them in the licence page data. Make the board-canvas light mode an option.
2. Build these primitives in components/ui/, each with props documented and a story on /dev/ui:
   - PhaseBar (with a 4-dot stepper variant for phone)
   - Seat (avatar, colour by seat index, buddy status line)
   - RoomCode (display only; UI-2 wires it)
   - PrimaryAction (56 px pill, sticky full width on phone)
   - StickyCard
   - LaneCard (visual only)
   - ChangesChip
   - Toast
   - BottomTabs
   - Sheet
   - GameTile
   - SavePointTimeline (visual only)
   - ReadyCheck and VoteSession (visual shells only; UI-3 and UI-4 add the behaviour)
   Leave UsageNote to T-48.
3. Party Room shell (spec section 3):
   - desktop: top bar with phase bar, left rail with seats, stage, buddy dock;
   - tablet: 64 px rail, buddy drawer;
   - phone: Buddy, Stage and Party bottom tabs, the stepper, a sticky primary action, full-bleed Play with the buddy in a bottom sheet.
   Mount the existing screens inside the stage unchanged, so everything still works before UI-2 to UI-6 land.
4. A seat colour helper: one colour per friend by seat index, exposed from the party state, used everywhere.
5. Motion: 150 ms UI and 400 ms spring tokens, both off under reduced motion.

## Done when

- `ci` is green with all e2e suites passing inside the new shell.
- /dev/ui shows every primitive at phone and desktop sizes (screenshots in the PR), and the axe check passes.
- PROGRESS.md marks UI-1 done.

## Source spec

The hybrid UI spec v1 (sections 1 to 3 and 6) is the source of truth for this task; its tokens and shell are copied into `docs/ui/design-system.md` in this PR.

## Rules for every UI task (from the M6 README)

- Playwright screenshots at 390x844 and 1440x900 for each screen touched, before and after side by side in the PR.
- No horizontal scroll at 360 px. Taps at least 48 px. Contrast at least 4.5:1 (axe in e2e). prefers-reduced-motion respected.
- The T-48 strings check stays green: no $, budget, cost or spend outside admin.
- Existing e2e suites (party, world-e2e, remix-e2e) pass. Move selectors to data-testid, never text.
- Own only your listed files. Shared primitives come from UI-1's components/ui/.
