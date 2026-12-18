## UI-5: play, feedback, live world

### Done

UI-5: play-first stage and live world (M6 wave 2, hybrid UI spec rows 8 and 9): the game is the Stage (big **Play** for the live world, **Play version n** during a playtest) in a frame (T-26d sandbox once PR 88 lands) with a thin HUD (friends in seat colours, who is building now), full-bleed on phones, phase bar collapsed to **Back to party** on desktop; the fun card after a session ("How fun? 1 to 5", tag chips too hard / too easy / confusing / more!, **Say more** hands over to the buddy); save points "v3 · what changed · fun · who · when · Rewind here" with a confirmation that names what changes and "Rewinding is free and keeps everyone's notes" (verified true); world toasts in the requester's colour for 4 s with a host **Undo** through the same confirmation; the call-out sheet as a bottom Sheet with big chips. Additive protocol fields: `playtest.tags`, `playtest.more`, `versions[].by`, `versions[].what` (no bump). Tests: `app/web/tests/e2e/play.spec.ts`, `tests/unit/play.test.tsx`, `tests/unit/playtest.test.tsx`, `server/agents/feedback/tests/feedback.test.ts`, `packages/protocol/tests/protocol.test.ts`; world-e2e, remix-e2e and party-e2e moved to `data-testid`. Screenshots: `docs/screenshots/UI-5/`. Decision [0065](../decisions/0065-play-stage-save-points.md), task [UI-5](../tasks/UI-5-play-world.md), feature pages [playtest.md](../features/playtest.md) and [live-world.md](../features/live-world.md).

### Follow-ups

- When T-26d (PR 88) lands: add `sandbox="allow-scripts allow-pointer-lock"` to the Stage frame in `components/play/PlayView.tsx`.
- Per-change Undo for a world toast through the merge queue's parked versions (T-51), instead of rewinding to the latest save point.
- `styles.css` still holds the old `.world-toast*`, `.world-frame` and `.callout-backdrop`/`.callout-sheet` rules, now unused: drop them in UI-7's sweep.
- The phase banner's "Play the game" link duplicates the big Play on the stage once built: UI-4 (NowPanel) can drop it.
