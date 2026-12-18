# UI-6: landing, gallery, remix pages, admin restyle

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-6. Allowed protected paths: none.
Rules: follow the M6 brief README "Rules for every UI task" and the hybrid UI spec v1
(sections 1, 2, 4 rows 1, 10, 11 and 12, 5 and 6).
Wave 2, after UI-1. Runs in parallel with UI-2, UI-3 and UI-5.

Files you own:

- `app/web/party/src/components/Landing.tsx`
- `app/web/party/src/components/GalleryPages.tsx`
- `app/web/party/src/components/RemixPage.tsx` and the game page
- the admin `Safety.tsx` and `HealthPage.tsx` views (restyle only)
- a "friends played" query in `server/gallery` (read-only addition)
- new files under `app/web/party/src/components/home/` (screen-local primitives and styles)
  and `app/web/party/public/landing/` (hero clip, poster, kit thumbnails)

UI-2 owns the join-by-code field: leave a slot for it on the landing page.

## Do

1. **Landing.**
   - A hero with a looping clip: the world-e2e video, re-encoded small and muted, with a poster frame.
   - The prompt "What should we make tonight?" starts a party with that pitch.
   - 6 kit chips with thumbnails.
   - A "Played by friends" strip of `GameTile`s.
   - A 3-step picture strip: Ideate, Realize, Implement (replaces the "How it works" text).
2. **Gallery.**
   - Shelves: Friends played, New, Multiplayer, Remix-friendly.
   - Each `GameTile` is 16:9 art with the title, the makers' avatar stack, a "% loved" score
     (from T-16 fun scores, hidden below a minimum number of ratings) and "N friends played"
     (accounts only). Pressing it shows Play.
   - Search plus kit filter chips.
   - Respect T-31 and T-31b visibility and content level.
3. **Game page.** A big Play button, then the tabs About, Recipe (redacted as in T-29) and
   Credits (a chain of chips). "Remix with friends" starts a seeded party (T-30 and T-30b
   behaviour unchanged).
4. **Admin restyle.** The queue list on the left, the case on the right, one action row, and
   the audit log below. Dollars stay here.

## Acceptance checks (each one is a test)

- Server: a game's card carries `loved` only at or above the minimum number of fun ratings;
  `friendsPlayed` counts distinct accounts that share a party with the viewer and played the
  game; guests get no `friendsPlayed`; the "friends" shelf never lists a non-public, hidden,
  unpublished or above-level game (`server/gallery` tests).
- Web unit: the landing prompt carries the pitch into the start sheet and the new party's
  first buddy message; kit chips fill the prompt; the strip shows `GameTile`s; the 2-tap
  start flow is unchanged.
- Web unit: the gallery shows the four shelves when not filtering and a flat grid when
  searching or filtering by kit; tiles show "% loved" and "N friends played".
- Web unit: the game page has About, Recipe and Credits tabs; Credits shows the chain as chips;
  "Remix with friends" links to T-30's remix page.
- Web unit: the admin page shows queue, case, one action row and the audit log.
- e2e (`tests/e2e/ui.spec.ts`): axe, 48 px taps and no horizontal scroll at 360 px on
  `/`, `/gallery`, a game page and `/admin`; reduced motion stops the hero clip.
- remix-e2e and the T-29 visibility matrix still pass.

## Done when

- `ci` is green, with remix-e2e and the T-29 visibility matrix passing.
- Screenshots of each screen (390x844 and 1440x900, before and after) are in the PR.
- `docs/progress/UI-6.md` marks UI-6 done.
