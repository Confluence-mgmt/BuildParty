## UI-6: landing, gallery, remix pages, admin restyle

### Done

UI-6: Landing, gallery, game and remix pages and admin restyled on UI-1's components (M6 wave 2, hybrid UI spec v1 rows 1, 10, 11, 12): landing hero with the world-e2e clip (68 KB, muted, poster; still under reduced motion), "What should we make tonight?" pitch sent once as the host's first buddy message (`Seat.pitch`, 2-tap start kept), 6 kit chips with thumbnails, "Played by friends" strip of `GameTile`s, Ideate/Realize/Implement picture strip, join-by-code slot for UI-2; gallery shelves (Friends played, New, Multiplayer, Remix-friendly) over an "All games" grid, search plus kit chips; server cards gain `loved` (from 5 fun ratings), `ratings`, `kit`, `multiplayer`, `friendsPlayed` (signed in, accounts sharing a party; read-only query) and `?kit=`; game page big Play, "Remix with friends", tabs About, Recipe, Credits (chain as chips); admin queue left, case right, one action row, audit below; health tiles restyled; e2e selectors moved to `data-testid`; `tests/e2e/ui6.spec.ts` (axe, 48 px, 360 px, reduced motion). Decision [0061f](../decisions/0061f-landing-gallery.md) ([task](../tasks/UI-6-landing-gallery.md), feature pages [gallery.md](../features/gallery.md), [party.md](../features/party.md), [ui.md](../features/ui.md)).

### Notes for later tasks

- Kit thumbnails for puzzle, racing and adventure are drawn SVGs in
  `app/web/party/public/landing/`; swap in screenshots when T-36 gives those
  kits shared worlds.
- UI-7 can re-record the landing and gallery from `tests/e2e/ui6.spec.ts`
  fixtures (`BP_SCREENSHOTS=1`).
