# 0011: web client (T-11)

- Status: accepted for M2 (reversible)
- Date: 2026-12-17
- Decided by: T-11 worker

## Choice

- React 19 + Vite + TypeScript in `app/web/`, own lockfile. The Vite entry is
  `app/web/party/index.html`; `app/web/index.html` stays the T-08 studio page,
  and the preview site copies only that page (`build_site.py` ignores the
  client's sources and build output).
- The shared packages are `file:` dependencies (`packages/protocol`,
  `packages/board`), so `make packages-test` (root install and build) runs
  first. The client is not in the root workspace, to keep the root lockfile
  out of parallel M2 tasks' way.
- Colyseus client `@colyseus/sdk` 0.18, matching the server (T-10).
- One config value picks the server: `VITE_PARTY_SERVER` at build time
  (`party/src/net/config.ts`). Empty means same origin, which is how the
  Docker image (T-17) serves `app/web/dist`.
- The Board view is pure over a `PartyView` (reducer in
  `party/src/lib/partyState.ts`), so component tests need no network.

## Wire convention (agreed with T-10, all in `party/src/net/connection.ts`)

- Room `party`, roomId = partyId. Join options: the protocol JoinMsg plus
  exactly one of `memberToken` (rejoin), `hostToken` or `inviteToken`.
- The server sends `welcome` {memberId, memberToken} (not in the protocol
  package yet), then a full `state`, then patches with `seq + 1`.
- Messages travel as `room.send(type, wholeProtocolMessage)` both ways.
- The client keeps a per-party seat in localStorage (name, tokens, member id,
  reconnection token): a reload or a second tab is the same member. A short
  drop reconnects with the reconnection token; a seq gap reconnects to get a
  full state.

## Mock server

`app/web/mock/` is a Colyseus 0.18 server that runs every change through
`packages/board` and follows the convention above, with a stand-in buddy
("pitch: Title - one line" posts a card) and test-only routes
(`/mock/parties/:id/cards`, `/mock/parties/:id/seed`). Playwright runs the
built client against it. T-15 deletes nothing: it points the e2e test at the
real server by changing `VITE_PARTY_SERVER`.

## Rejected

- Joining the root npm workspace: shared lockfile churn with T-10 and T-12.
- Colyseus schema state sync: the protocol already defines JSON state and
  patches, shared with non-Colyseus clients later (Godot, Roblox).
