# 0061f: landing, gallery shelves, "% loved" and "friends played"

Status: accepted (UI-6, M6 wave 2; hybrid UI spec v1 section 4 rows 1, 10, 11, 12).
Reversible: client layout plus three read-only fields on the gallery list.

## What we chose

- **The landing prompt's pitch becomes the host's first buddy message.** The
  server's create-party body stays as it is: the client keeps the pitch in the
  new party's seat (`Seat.pitch`, localStorage) and `PartyPage` sends it once as
  `chat-to-buddy` after it connects, then drops it. Still 2 taps to a lobby
  (T-43): the prompt's "Start a party" opens the start sheet.
- **"% loved" = share of T-16 fun ratings that are 4 or 5**, shown only from
  `LOVED_MIN_RATINGS` = 5 ratings (`server/gallery/src/recipe.ts`), so one
  friend's 5 is never "100% loved". The old "fun 4.5/5" stays on the game page.
- **"Friends" = accounts that hold a seat in a party you hold a seat in**
  (T-27 `account_members`). `GalleryStore.friendsPlayed` counts distinct such
  accounts in `gallery_plays` (account plays only, any day), with one read-only
  query on the shared database; no table, no counts. Signed-in viewers only,
  a count and never names, and only on the public list (so it can't reveal a
  link-only, private, hidden or above-level game: T-31, T-31b).
- **Kit families** (`server/gallery/src/kits.ts`): six chips (platformer,
  arena, open world, puzzle, racing, adventure) group server/flow's kit slugs;
  a game without a recorded kit falls back to its GameSoul kit line, then its
  genre words. `multiplayer` = started from a T-19 shared-world kit. `?kit=`
  filters the list; `?genre=` still works for old links.
- **Shelves are built in the browser from one list** (Friends played, New,
  Multiplayer, Remix-friendly = remixed at least once), with an "All games"
  grid under them so every game stays one tap away; searching, filtering or
  sorting shows the grid only.
- **Game page tabs About, Recipe, Credits.** Credits shows makers and the
  remix chain as chips, nearest original first. "Remix with friends" opens
  T-30's remix page unchanged.
- **Admin**: queue left, one open case right with a single action row, audit
  log below; dollars stay on admin pages only (T-48).
- **Screen CSS in `components/home/home.css`**, not `styles.css`, so the
  parallel UI tasks don't collide; UI-1 primitives are used, not restyled.

## Why

Spec rows 1 and 10 to 12: show real games and friends' activity instead of
raw counts (Roblox Friend Activity, Spawn's "% loved"), one prompt to start
(SEELE), credits as a chain (Dreams). A minimum rating count keeps tiny
samples from looking like praise.

## Later

- Kit chips for puzzle, racing and adventure use drawn thumbnails until those
  kits get shared worlds (T-36) and real screenshots.
- Friends counts could use a "played with" table if parties get very large.
