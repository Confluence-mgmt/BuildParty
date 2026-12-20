# UX backlog

Rough edges left after the M6 UI overhaul, found while recording the UI-7
journey (`make ui-journey`, screenshots in [screenshots/UI-7/](screenshots/UI-7/)).
The journey's UX lint (axe WCAG 2.1 AA, 48 px taps, no sideways scroll at
360 px) passes on every screen; these are the things a lint can't see.
Each row can become a small task. Rows 1 to 6 were fixed in
[UI-9](tasks/UI-9-ux-backlog-fixes.md) and rows 7 to 9 in
[UI-10](tasks/UI-10-ux-backlog-low-rows.md); the journey checks each, so the backlog is empty. Severity: **high** blocks or confuses the
main flow, **medium** looks broken or wastes a tap, **low** is polish.

| # | Screen | Issue | Severity |
|---|---|---|---|
| 1 | Party Room, Play (host) | No way to publish from the party. Once the game is built the host has to find **My games** or `/me/publish` on their own; the save points or the Stage should offer "Publish this version". | high, fixed in UI-9 |
| 2 | Plan and build lanes | A lane nobody claimed shows "Director's buddy" (build lanes) or "Director · 1 task" (plan) as its owner, with a grey "D" seat. It should read "Open: tap to claim" until a friend claims it. | medium, fixed in UI-9 |
| 3 | Every phone screen | The cookie notice stays pinned at the bottom until someone taps OK. In the live world it sits on top of the world toast and the game. Show it once on the landing or join page, not over play. | medium, fixed in UI-9 |
| 4 | Rewind sheet (desktop) | A world toast from the live world is still on screen over the rewind sheet after "Back to party" (its Undo competes with "Yes, rewind"). Toasts should clear when the person leaves the world. | medium, fixed in UI-9 |
| 5 | Board vote (phone) | The floating "Talk to <buddy>" button covers the bottom card's text and Pick button while scrolling the Board. Leave room under the last card, or tuck the button away while a vote is open. | medium, fixed in UI-9 |
| 6 | Host rail, Play phase | The host controls still show "Start ideate" / "Start implement" and a disabled "Plan approved" after the game is built; in Play they read like a way back that resets the game. Hide phase buttons that don't apply. | medium, fixed in UI-9 |
| 7 | Stage after the build (phone) | The finished build lanes (all Ready) stay on the Stage under the playtest, so the phone scrolls past three full lane columns to reach the save points. Collapse them to one "3 of 3 lanes ready" line once built. | low, fixed in UI-10 |
| 8 | Style reveal | "Votes are in (anyone who didn't vote took the recommended look)" is long and reads like a warning. Say "Glowing pixel caves wins! (Mike didn't vote, so he took the recommended look.)" or drop the aside. | low, fixed in UI-10 |
| 9 | Landing, "Played by friends" | With no cover yet, tiles show a big letter on a grey card (G, R, C). Use the kit thumbnail as the fallback cover. | low, fixed in UI-10 |

Seen only on the mock server, so check on the real one before fixing:
"Couldn't load your usage right now" in the host rail (the mock has no usage route).
