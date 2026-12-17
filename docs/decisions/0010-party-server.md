# 0010: party server wire format and storage (T-10)

- Status: accepted for M2
- Date: 2026-12-17
- Decided by: T-10 worker (choices later tasks build on; T-11, T-12, T-15 read this)

## Choices

1. **No Colyseus Schema state.** The room keeps a plain protocol
   `BoardState` and sends protocol `state` messages: a full state on join or
   reconnect, then JSON patches with `seq`. Reason: the protocol already
   defines this, the Board logic is pure functions over plain objects, and a
   Godot or web client needs no Schema codegen. Cost: patches are JSON, not
   binary deltas (fine for a Board of a few KB).
2. **roomId = partyId, room name `party`.** Every saved party gets its room
   back at boot, so `joinById(partyId)` works after a restart. Rooms do not
   auto-dispose [follow-up: unload idle parties when there are many].
3. **Identity.** Member ids are random (`m_` plus 10 characters), not
   Colyseus session ids. A join sends `welcome` with the member id and a
   member token. Credentials: invite token (new guest), host token, member
   token (rejoin). All three are 32 random bytes, stored as SHA-256 hashes.
   `welcome` is not in `packages/protocol` yet [follow-up: add it in a small
   protocol PR].
4. **Event log.** Each accepted Board action is stored as `{action, input}`
   (append-only `events` table) and a full snapshot every N events (default
   25). Restore = latest snapshot plus replay of later events through the same
   pure functions. Connection flags are not history: on restore everyone is
   disconnected. An event that no longer replays is logged and skipped, not
   silently changed.
5. **Party size.** The brief said 8; the protocol (`BoardState.members`
   max 6, `MAX_MEMBERS`) and the spec say 2 to 6 people. People are capped at 6
   and each person to 2 tabs (12 connections per room).
6. **Buddy messages are private.** `buddy-say` goes only to that member's own
   connections.
7. **Rooms are server-made and private.** Colyseus's public matchmake
   routes run `onCreate` before any auth, so `onCreate` needs a per-process
   secret that only `ensureRoom` passes, and refuses a second room for the
   same party. Rooms are private, so only `joinById` reaches them.
8. **Schema migrations.** Tables are created with `CREATE TABLE IF NOT
   EXISTS` next to the Drizzle definitions (`src/db.ts`), kept in step by a
   round-trip test. Add drizzle-kit migrations when the first column changes.
