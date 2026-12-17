# 0009: M2 app server and hosting

- Status: accepted for M2 (reversible)
- Date: 2026-12-17
- Decided by: orchestrator (M2 plan), recorded by T-09

Revisit at M3 (live world) or when Mike gives a host token.

## Choice

- One TypeScript service (Node LTS) in server/app/, packaged as a single Docker image. The image includes the harness and Godot 4.6.3 headless, so a build can run next to the party.
- Real-time: Colyseus (MIT) rooms. A PartyRoom holds the Board state now, and GameRooms come in M3. One real-time stack for both.
- Storage: SQLite through Drizzle ORM. The schema is kept Postgres-compatible, so moving to a managed Postgres later is a config change.
- Identity: guest names plus invite tokens. No accounts in M2.
- Hosting: provider-agnostic. Everything is verified in CI with docker compose and multi-client tests. Deploy target when Mike provides a token: Fly.io, one machine, with a volume for SQLite. Edgegap stays the M3 game-room host.

## Why this is the most reversible option

No vendor lock-in. Nothing is hosted until Mike adds a token, so nothing costs money while he is away. A Docker image runs on Fly, Render, a VPS or Edgegap. SQLite moves to Postgres through Drizzle. Colyseus is already the planned M3 stack.

## Rejected for now

- Cloudflare Workers / Durable Objects: no Godot in the runtime.
- Supabase realtime: a second real-time system next to Colyseus.
- Paid hosting before an owner token exists.

## Shared code (T-09)

- `packages/protocol`: zod schemas and inferred types for Party, Member,
  Card, Lane, Task, Claim, StatusLine, Callout, BoardState and the client and
  server messages, with a protocol version. `docs/protocol.md` is generated
  from them.

- `packages/board`: pure Board functions (no I/O) that the party server
  (T-10), the Director (T-13) and tests share.

- The root `package.json` is an npm workspace for `packages/*` only. Each
  `server/*` package keeps its own lockfile and `npm ci`; a server or app
  package that needs the shared code can import `@buildparty/protocol` and
  `@buildparty/board` by name once the root workspace is installed and built
  (`make packages-test`), or join the workspace list.
