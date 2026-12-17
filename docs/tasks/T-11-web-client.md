# T-11: web client (join, lobby, Board, buddy chat)

- Wave: M2 wave 2 · Depends on: T-09 · Runs beside: T-10, T-12, T-17 ·
  Milestone: M2
- Allowed protected paths: (none)

## Goal

A friend taps an invite link on a phone, picks a name, and is in a lobby with
a shared Board and a private chat with their buddy.

## Files

- `app/web/` (React + Vite + TypeScript client, `mock/` server, tests);
  `app/web/index.html` stays the T-08 studio page
- `Makefile` target `web-test`; `scripts/preview/build_site.py` skips the
  client's build folders when it copies `app/web`
- `docs/decisions/0011-web-client.md`, `docs/PROGRESS.md`

Uses `packages/protocol` and `packages/board`; does not change them.

## Do

1. React + Vite + TypeScript, mobile-first, one page app with routes
   `/join/:token` (name entry) and `/party/:id` (lobby, Board and chat).
2. Colyseus JS client. Until T-10 merges, develop against a local mock
   server built on `packages/board` (`app/web/mock/`). The switch to the real
   server is a single config value.
3. Layout: on a phone, tabs Buddy chat, Board, Party; on a desktop, three
   columns: members and status lines left, Board middle, chat right.
4. Board view: pitch cards with author, title, one line and refs; tap to
   vote up or down; merged cards show their parents; lanes with owners and a
   claim button; a task list grouped by lane with gate badges; live status
   lines per agent.
5. Host controls: mode picker (everyone pitches, one leader with leader
   selection, inspire us), start next phase, approve plan.
6. Buddy chat: text in, buddy-say messages out, typing indicator; a mic
   button that is disabled and marked "voice later".
7. Accessibility basics: labels, focus order, works at 360 px wide.

## Acceptance checks (each becomes a test or CI step, written first)

- Component tests (Vitest + Testing Library) for the join page, Board cards
  and votes, merged cards, lanes and claim, task gate badges, status lines,
  host controls, buddy chat with typing and the disabled mic.
- A Playwright test against the mock server: 2 browsers join, both see a new
  card and the votes update live; no horizontal scroll at 360 px.
- Phone and desktop screenshots attached to the PR.
- `ci` green; PROGRESS.md updated, T-11 done.

## Out of scope

Voice, the game canvas (M3), the real server wiring beyond config (T-15),
hosting the client (T-17).
