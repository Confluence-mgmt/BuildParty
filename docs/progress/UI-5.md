## UI-5: play, feedback, live world

### Done

UI-5: play-first stage and live world (M6 wave 2, hybrid UI spec rows 8 and 9): the game is the Stage (big **Play** for the live world, **Play version n** during a playtest) in T-26d's sandboxed frame with a thin HUD (friends in seat colours, who is building now), full-bleed on phones, phase bar collapsed to **Back to party** on desktop; the fun card after a session ("How fun? 1 to 5", tag chips too hard / too easy / confusing / more!, **Say more** hands over to the buddy); save points "v3 · what changed · fun · who · when · Rewind here" with a confirmation that names what changes and "Rewinding is free and keeps everyone's notes" (verified true); world toasts in the requester's colour for 4 s with a host **Undo** through the same confirmation; the call-out sheet as a bottom Sheet with big chips. Additive protocol fields: `playtest.tags`, `playtest.more`, `versions[].by`, `versions[].what` (no bump). Tests: `app/web/tests/e2e/play.spec.ts`, `tests/unit/play.test.tsx`, `tests/unit/playtest.test.tsx`, `server/agents/feedback/tests/feedback.test.ts`, `packages/protocol/tests/protocol.test.ts`; world-e2e, remix-e2e and party-e2e moved to `data-testid`. Screenshots: `docs/screenshots/UI-5/`. Decision [0065](../decisions/0065-play-stage-save-points.md), task [UI-5](../tasks/UI-5-play-world.md), feature pages [playtest.md](../features/playtest.md) and [live-world.md](../features/live-world.md).

### Follow-ups

- Per-change Undo for a world toast through the merge queue's parked versions (T-51), instead of rewinding to the latest save point.
- `styles.css` still holds the old `.world-toast*`, `.world-frame` and `.callout-backdrop`/`.callout-sheet` rules, now unused: drop them in UI-7's sweep.
- The phase banner's "Play the game" link duplicates the big Play on the stage once built: UI-4 (NowPanel) can drop it.

### Handoff (Dec 18)

- **State:** PR 106 (branch `claude/project-thread-6ds240`) has every UI-5 feature, two independent reviewer rounds addressed, auto-merge (squash) on. Main merged in at 06:00 UTC (after T-26d #88, T-15g #111, UI-2, UI-6, T-54c #109). The last full CI run (27d3fe8) was all green; the run after that failed only on the call-out e2e marker check, which is now fixed in the head.
- **Left:** nothing in scope. Wait for green CI; re-merge main if a conflict appears. The follow-ups above (per-change Undo, etc.) are new tasks.
- **Gotchas:** the Stage frame (`components/play/PlayView.tsx`) carries T-26d's `sandbox="allow-scripts allow-pointer-lock"`; call-outs come in as `"null"`-origin messages from the page's own frames (`lib/callout.ts`). The bottom Sheet slides in, so e2e checks must measure positions after `getAnimations()` finish (`tests/e2e/callout.spec.ts`). Format only the files you own with `prettier --print-width 180`; PartyScreen is hand-edited to keep its diff small. After merging main, run `npm run build` in `packages/protocol`, then `make docs-fix`.
- **First step on resume:** check PR 106's checks. If one is red, read its job log (`gh api repos/Confluence-mgmt/BuildParty/actions/jobs/<id>/logs`), reproduce with `npx playwright test <spec> --trace off` in `app/web`, then fix and push.
