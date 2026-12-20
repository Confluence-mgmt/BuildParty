## UI-7: UX end to end re-record + journey video

### Done

UI-7 (M6 wave 3): **M6 (UI overhaul) is done.** One journey test,
`app/web/tests/e2e/journey.spec.ts`, takes three friends (Mike hosting on a
desktop, Ana on a phone, Raj on a laptop) through the whole product on the new
UI against the mock party server ($0): landing, room code, lobby, buddy chips,
Board vote and reveal, style vote and reveal, plan ready-check and Lock it in,
build lanes, the game as the Stage, play and rate, the live world with a toast,
a save-point rewind, publish, and the gallery game page (17 steps, 35 screens).
Every screen gets the UX lint (axe WCAG 2.1 AA, every visible control 48 px,
no sideways scroll at 360 px); findings are collected and fail the test at the
end. The lint found and UI-7 fixed: the Board's Pick button said "Pick X" while
showing "Picked ✓" (axe label-content-name-mismatch; now "Picked X", the tick
`aria-hidden`), and the publish page's visibility and cover radios were 23 px
taps (now 48 px rows). The recording also showed a bug no lint rule
catches: on a 1280 px laptop the build lanes squeezed each lane title to one
letter a line (12 px wide); the status badge now wraps under the title
(`components/plan/plan.css`) and the journey asserts titles stay over 60 px.
The journey runs in `web-test` on every PR; `make
ui-journey` also records it: one screenshot per step at 390x844 and 1440x900 (Raj's
extra ones at 1280x800, named `laptop`),
`sheet.png`, `steps.json` and a side-by-side `journey.mp4`
(`scripts/ui/journey-video.sh`, ffmpeg). Sheet and video in
`docs/screenshots/UI-7/`; walkthrough page with every step:
<https://claude.ai/artifact/Fqn1jYGUx2LsTQJ6WUGmfV> (project files
`ui-redesign/journey-v1/`). Rough edges a lint can't see:
[ux-backlog.md](../ux-backlog.md) (9 rows, 1 high: no Publish entry point in
the party). party-e2e (real server, dry workers) passed 4 of 4 locally on
the new UI; world-e2e and remix-e2e (real Godot) run on this PR's `ci`. Feature page [ui.md](../features/ui.md) ("UX journey"),
[task](../tasks/UI-7-ux-journey.md).

### Review follow-up

The independent review of PR 142 (it merged on green `ci` before the review
was in) asked for: both sizes on every step (step 4 now has Mike's desktop,
step 14 the rewind sheet on Mike's phone, linted too), Raj's 1280x800 shots
named `laptop`, before/after pairs for the screens UI-7 changed
(`docs/screenshots/UI-7/before-after-*.jpg`: publish at 390 and 1440, build
lanes at 390, 1440 and 1280), and lane titles back to
`overflow-wrap: anywhere` so a long unbroken title can still shrink (the
journey's over-60 px check stays).

### Notes for later tasks

- The journey uses the mock server's hooks for what agents do (seed, vote,
  style, approval, build-step, play, reload) and browser routes for the
  account, publish and gallery APIs (the mock has none). Real-server coverage
  of the same screens stays in party-e2e, world-e2e and remix-e2e.
- A screen change that breaks the journey: fix the selector in
  `journey.spec.ts` by `data-testid`, never by text.
- Lint waits for finite animations to finish before axe (sheets fade in; a
  mid-fade sheet reads as low contrast).
