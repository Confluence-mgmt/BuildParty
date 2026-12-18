# Architecture

One page. Details live in [features/](README.md#features) and
[decisions/](decisions/README.md); the product spec is [spec.md](spec.md).

## System map

```text
 friend's browser (phone or desktop)
   app/web: React shell  ── Colyseus WebSocket ──►  party server (server/app)
   │  Board, chat, votes, call-out sheet            ├─ party room (Colyseus): Board, lanes, votes
   │                                                ├─ buddies, Director, Producer, Art Director
   │  Godot web build in an iframe                  ├─ budget meter, safety, gallery, remix, auth
   └─ Godot WebSocket ── /play/:partyId proxy ──►   ├─ harness ─► gates ─► merge queue
                                                    │      (worker copies in ProcessSandbox)
                                                    ├─ live reload ─► game server (headless Godot,
                                                    │                 one per party, server/gamehost)
                                                    └─ SQLite + game repos + saves on one data volume
                                                       (backups to a local dir, R2 later)
```

- **Party room:** Colyseus, one room per party, in `server/app/src/room.ts`.
  It carries the Board, chat, votes and status. Protocol: [protocol.md](protocol.md).
- **Games:** a headless Godot 4.6.3 server per party plus the same game's web
  or desktop export as clients. Every Godot run on party code (server,
  export, import) goes through one launcher and runs in its own uid and
  namespaces, out of reach of the app ([game isolation](features/game-isolation.md)).
- **Change path:** a task (plan, call-out or buddy request) runs in the
  [harness](features/harness.md), passes the [gates](features/gates.md), goes
  through the per-game merge queue, then [hot reload](features/hot-reload.md)
  puts it into the running world.
- **Models:** Claude only. Opus for Director, Producer, reviewer and lead;
  Sonnet for workers, buddy questions and call-out drafts; Haiku for small
  talk, consent and safety checks.

## Netcode decision

**Games use Godot's built-in WebSocket multiplayer behind the `Net` module
(`games/_shared/net/`). Colyseus runs only the party room.** Games never talk
to Colyseus. This is a deliberate choice, not a gap: GDExtensions such as the
Colyseus Godot SDK need special web export templates and a native build per
platform, the main risk for phones, while Godot's WebSocket peer works on web
and desktop with stock templates. All game netcode sits behind `Net`, so a
later swap (Colyseus or ENet) touches one module. Recorded in
[decision 0018](decisions/0018-m3-live-world.md) (M3) and built by T-18.

## Lane disagreements

When two lanes change the same file, the merge queue's `DirectorResolver`
(`server/mergequeue/src/director.ts`) first tries a line three-way merge
when the edits are apart. Otherwise it posts a conflict card and asks both
lane owners; if they disagree, the leader decides (leader mode) or the group
votes (everyone mode). If nobody decides before the host's timeout, the
Director's pick applies and one tap undoes it. The losing version is parked,
never dropped ([decision 0051](decisions/0051-lane-disagreements.md),
[feature page](features/merge-queue.md)). Every live party runs it since
T-51b: `server/app/src/conflicts.ts` is the party's Director for its game's
queue, owners answer through their buddy or the Board card, and the card is
the session's `conflicts` ([decision 0051b](decisions/0051b-live-conflicts.md)).

## Where things run

Everything runs in one Docker image (`Dockerfile`, [deploy.md](deploy.md)):
party server, harness, game servers and the web build. Not hosted yet: no
domain, no Fly deploy, no Edgegap. Items only Mike can unblock are in
[launch.md](launch.md#needs-mike).
