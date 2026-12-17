# T-29: gallery and recipe pages

- Wave: M4 wave 2 (with T-30 remix and T-31 publish safety) · Depends on: T-27, T-28 merged · Milestone: M4
- Allowed protected paths: (none)

## Goal

A place to find games friends made, play them right away in the browser, and
see exactly how they were made.

## Files

`server/gallery/` (new); the party server mounts it (`server/app/src/server.ts`,
`main.ts`, `gallery.ts`, the playtest build hook in `agents.ts`); one guard
helper in `server/auth` (`requireAccount`, `hostAccountsOf`); web pages in
`app/web/party/src` (`/gallery`, `/gallery/:slug`, `/me/publish`);
`Makefile`, `deploy/build-app.sh`; decision 0029.

## Do

1. Publish flow (host account only): pick a version; title, one-line pitch,
   cover (newest screenshot by default or a new one through T-25), tags
   (genre from GameSoul), visibility (private, friends link, public); run the
   publish checks (T-31 interface, stubbed until wired); freeze the tag and
   build. Unpublish any time.
2. Gallery (`/gallery`): public games, sort by new, most played, most
   remixed; filter by genre and content level (default from the viewer's
   setting); search titles and pitches. Phone first.
3. Game page (`/gallery/:slug`; `/play/<slug>/` is taken by party builds):
   Play runs the web build in place, credits with the remix chain, versions,
   Remix (T-30), Download (T-28 export), Report (T-31).
4. Recipe tab: GameSoul, style bible, plan and lanes with who directed each,
   plan history, style frames, assets with providers and licenses, key
   prompts. No private chat, keys or emails.
5. Counters: plays (once per viewer per day), remixes, fun score (T-16).
6. Server-rendered meta tags on game pages so links unfurl.

## Acceptance checks (each a test, written first)

- Publish and unpublish (`server/app/tests/gallery.test.ts`).
- The visibility matrix: private, link and public for logged out, guest,
  signed-in stranger, maker, owner and admin (same file).
- Recipe redaction: planted chat, memory, tokens, run logs, keys and emails
  never reach a response (`server/gallery/tests/recipe.test.ts`, and over
  HTTP and in the page HTML in `server/app/tests/gallery.test.ts`).
- Playwright: publish a game, then find it logged out, play it and view its
  recipe (`app/web/tests/party-e2e/gallery.e2e.spec.ts`, in `party-e2e`).
- `ci` green.

## Out of scope

Comments and likes beyond counters, monetization, the remix flow itself
(T-30), the safety checks and the admin queue (T-31).
