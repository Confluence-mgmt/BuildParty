# T-10: party server (Colyseus PartyRoom, persistence, invites)

- Wave: M2 wave 2 · Depends on: T-09 · Milestone: M2
- Runs beside: T-11 web client, T-12 buddy agent (owns `server/agents/buddy/`), T-17 Docker
- Allowed protected paths: (none)

## Goal

A real-time party: the host creates it, friends join by link, everyone sees
the same Board live, and it survives restarts.

## Files

- `server/app/` (own lockfile), `Makefile` targets `app-test` and `app`
- `docs/decisions/0010-party-server.md`, `docs/PROGRESS.md`

## Do

1. Node LTS + Colyseus server in `server/app/`. A PartyRoom whose state
   mirrors BoardState. Every client message runs through the
   `packages/board` actions; invalid ones are rejected with a notice.
2. HTTP: `POST /parties` returns `{partyId, inviteUrl, hostToken}`;
   `GET /invite/:token` returns join info; `GET /health`.
3. Invite tokens: random, revocable, optional expiry. Guests pick a name;
   reconnection keeps the same member (Colyseus reconnection token).
4. Persistence: SQLite via Drizzle. Append-only event log plus a snapshot
   every N events; restore the room from storage on restart.
5. Buddy hook: `BuddyGateway` {onMemberJoined, onChat(memberId, text),
   say(memberId, text)} with a stub. T-12 provides the real one, T-15 wires it.
6. Rate limits per member and a max party size.
7. Unit tests and a 3-client integration test.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green, including the 3-client integration test: create, join, vote,
  claim lane, disconnect and reconnect, server restart then state restored
  (`server/app/tests/integration.test.ts`, plus `crash.test.ts` for a real
  SIGKILL restart).
- The server starts locally with a plain node command (`make app`, or
  `npm start` in `server/app`); docker compose comes with T-17.
- PROGRESS.md updated; T-10 done.

## Out of scope

UI, models, deploy.
