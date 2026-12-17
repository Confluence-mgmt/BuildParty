# server/app: party server (T-10)

One TypeScript service (decision 0009): a Colyseus `PartyRoom` per party that
holds the shared Board, HTTP routes for parties and invites, and SQLite
storage through Drizzle. Wire format and choices: `docs/decisions/0010-party-server.md`.

## Run

```sh
make app            # builds packages/*, installs, starts on :2567
# or, after `make packages-test`:
cd server/app && npm ci && npm start
```

Environment: `PORT` (2567), `HOST` (0.0.0.0), `DATABASE_PATH`
(`./data/buildparty.sqlite`, folders created), `WEB_DIR` (static files at `/`
with an SPA fallback), `PUBLIC_URL` (base of invite links; default the
request's origin), `SNAPSHOT_EVERY` (25), `RECONNECT_SECONDS` (60),
`INVITE_TTL_SECONDS` (0 = no expiry). Docker: T-17 runs `npm start` here
after the root `npm ci && npm run build`.

## HTTP

| Route | Body / auth | Answer |
|---|---|---|
| `GET /health` | | 200 `{ok, protocol, parties}` |
| `POST /parties` | `{hostName?, budgetUsd?, mode?, inviteTtlSeconds?}` (`{}` is fine) | 201 `{partyId, inviteUrl, inviteToken, inviteExpiresAt, hostToken, hostMemberId, maxMembers}`; 429 over 10 per minute per address |
| `GET /invite/:token` | | 200 `{partyId, roomName, hostName, phase, mode, members, maxMembers, full, expiresAt}`; 404 unknown; 410 revoked or expired |
| `POST /parties/:id/invites` | `Authorization: Bearer <hostToken>`, `{ttlSeconds?}` | 201 `{inviteToken, inviteUrl, expiresAt}` |
| `DELETE /parties/:id/invites/:token` | host token | 204; 404 when not a live invite of this party |
| `GET /parties/:id` | | 200 `{partyId, roomName, phase, members, maxMembers}` (loads the room) |
| `GET /parties/:id/game` | | 200 `{partyId, enabled, status, gameSlug?, version?, players, restarts?, host?, error?}` (T-22, no token) |
| `POST /parties/:id/game` | host token, `{gameSlug?, version?}` | 201 `{url, token, status, ...}`: starts the party's world |
| `DELETE /parties/:id/game` | host token | 204: stops it |
| `GET /parties/:id/game/logs` | host token, `?limit=` | 200 `{lines: [{t, partyId, stream, line}]}` |
| `GET /worlds/<slug>/...` | | the world's Web export (T-22) |
| WebSocket `/play/:partyId` | game token (in the game) | proxied to the party's game server (T-22, `server/gamehost`) |

## Room `party` (roomId = partyId)

- Join: `client.joinById(partyId, {v: 1, type: "join", name, buddy?, <one credential>})`
  where the credential is `inviteToken` (new guest), `hostToken`, or
  `memberToken` (rejoin as the same member, also after a restart).
- The server answers `welcome` `{partyId, memberId, memberToken, maxMembers}`,
  then `state` with `full`. Every change after that is a `state` with `seq`
  one higher and a JSON `patch`.
- Client messages: `room.send(msg.type, msg)` with a protocol `ClientMessage`.
  Rejected ones come back as `notice` (`level: "warn"`, `code` = Board error
  code, or `rate-limited`, `invalid-input`, `not-allowed`).
- T-22: `join-world` starts (or keeps) the party's game world; every member
  gets `game` messages (on join, on join-world, on every change). Only the
  host can switch a running world to another game. A world that gives up
  after 3 crash restarts is a `notice` with code `world-crashed`.
- Short drops: `client.reconnect(room.reconnectionToken)` within
  `RECONNECT_SECONDS` keeps the session.
- Limits: 6 people (protocol `MAX_MEMBERS`), 2 tabs per person (12
  connections), 10 Board messages per second per member (burst 20),
  chat-to-buddy 1 per 2 seconds (burst 3), joins 10 at once then 1 per 5
  seconds (per member for token joins, one bucket per party for invite joins). Buckets
  survive leaving and rejoining. WebSocket messages up to 32 KB.
- Member tokens: a join with `memberToken` keeps that token; host and invite
  joins get a new one. The newest 5 per member stay valid.
- Rooms are private and made only by the server (`ensureRoom`); Colyseus's
  public `/matchmake/create` and `joinOrCreate` routes cannot open one.

## Code

- `src/party.ts`: Board plus event log, no networking. `apply(action, input)`
  runs a `packages/board` action; accepted changes are appended to `events`,
  with a snapshot every `SNAPSHOT_EVERY`. `Party.restore` replays.
- `src/room.ts`: the Colyseus room (auth, messages, patches, reconnection).
- `src/server.ts`: HTTP routes and `createPartyServer(config, {buddies})`.
- `src/buddy.ts`: `BuddyGateway` and `PartyLink`; `StubBuddyGateway` until
  T-12's real gateway is wired in by T-15.
- `src/db.ts`: Drizzle tables and the `Store`. Tokens are stored hashed.
- `src/patch.ts`: JSON Patch diff and apply (clients can reuse `applyPatch`).

## Tests

`make app-test`: unit tests, `tests/integration.test.ts` (3 clients: create,
join, vote, claim lane, drop and reconnect, restart), `tests/http.test.ts`
(routes, invites, party size, rate limits, static files) and
`tests/crash.test.ts` (SIGKILL the real process, restart, Board restored).
