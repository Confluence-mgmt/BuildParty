# Party

## What it does

Two to six friends meet in one party: the host starts it in 2 taps, friends
join from an invite link or QR code, and everyone sees the same Board, chat
and phase bar (ideate, realize, implement) on phone or desktop.

## How it works

- Party server `server/app/` (Express plus a Colyseus `party` room per party,
  roomId = partyId). Entry `src/main.ts`, wiring `src/boot.ts` (`startApp`),
  room `src/room.ts`, HTTP routes `src/server.ts` and `src/party.ts`.
- Invite, host and member tokens are hashed in SQLite (Drizzle, `src/db.ts`);
  an append-only event log plus snapshots restores every party at boot.
- Shared protocol in `packages/protocol` (zod schemas, generated
  [protocol.md](../protocol.md)).
- Web client `app/web/party/` (React, Vite): landing, `/join/:token`,
  `/party/:id` lobby, onboarding tour, share sheet, error pages (T-43).
- Landing (UI-6): a hero with a muted looping clip (poster only under reduced
  motion), the prompt "What should we make tonight?" (its pitch is sent once
  as the host's first buddy message when the lobby connects), 6 kit chips that
  fill the prompt, a "Played by friends" strip and the Ideate, Realize,
  Implement picture strip; a slot (`data-testid="join-slot"`) for UI-2's
  join-by-code field. Still 2 taps to a lobby.
- One member token per device, revoke rules and signed world tickets (T-32a);
  one limiter in front of every route (T-41, [routes](../ops/routes.md)).
- Decisions: [0009](../decisions/0009-m2-app-server.md),
  [0010](../decisions/0010-party-server.md),
  [0011](../decisions/0011-web-client.md),
  [0015](../decisions/0015-m2-wiring.md),
  [0032a](../decisions/0032a-security.md), [0041](../decisions/0041-rate-limits.md).

## How to test it

- `make app-test`: 3-client integration test with restart and a SIGKILL crash.
- `make web-test`: Vitest plus Playwright on the mock Colyseus server.
- `make party-e2e` (CI job `party-e2e`): three browsers, desktop and phone.

## Limits

- 6 people, 2 tabs each. One server process; no horizontal scale yet.
- Not hosted: no domain, no production deploy (Mike: after the roadmap).

## Borrowed from

Colyseus (MIT) for the room. Party layer modelled on Summer Board's visible
protocol (its backend is closed).
