## UI-9: fix the UX backlog's high and medium rows

### Done

UI-9: the six high and medium rows of [ux-backlog.md](../ux-backlog.md),
found by the UI-7 journey. (1) The host gets **Publish to the gallery** under
the save points once there is a game (a link to `/me/publish?game=<slug>`;
not for Roblox games; friends don't see it). (2) A lane nobody claimed reads
**Open lane** with a **Claim** button on the plan, and "Open lane: the
Director's worker builds it" on the build board, instead of "Director's
buddy". (3) The site footer with the cookie notice is hidden while the world
is full-bleed. (4) "Back to party" clears the world toast. (5) The sticky
"Talk to <buddy>" button is off while a Board vote is open. (6) In Play the
host controls no longer offer "Start ideate" or "Plan approved". The UI-7
journey checks each one (it fails on the UI before this task) and clicks the
new Publish button on its way to the publish page. Before/after pairs in
`docs/screenshots/UI-9/`. Task [UI-9](../tasks/UI-9-ux-backlog-fixes.md);
feature pages [plan-and-build.md](../features/plan-and-build.md),
[playtest.md](../features/playtest.md), [live-world.md](../features/live-world.md).

### Notes for later tasks

- Rows 7 to 9 of the backlog (low) are still open.
- `LaneView.open` (components/plan/lanes.ts) and `LaneCard`'s `open` prop
  mark an unclaimed lane; `WorldToast`'s `playing` prop clears it on leaving
  the world.
