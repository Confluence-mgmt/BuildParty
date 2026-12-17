# 0026: Three friends build live (M3 integration)

Status: accepted (T-26). Builds on 0020 and 0020b (hot reload), 0021
(call-outs), 0022 (game hosting), 0023 (merge queue), 0024b (kit saves).

## Decision

- **The party's harness runs go through the game's merge queue.** With hot
  reload on, `PartyAgents` wraps its harness in `queuedRunner`
  (`server/app/src/queue.ts`): the run starts from `queue.copyLive()`, the
  harness (a child process, or any `HarnessRunner`) works on that copy, and
  what it changed goes to the game's one `MergeQueue` (T-20b's
  `GameQueues`). The queue rebases it, asks the Director on a line clash,
  re-checks the merged tree, writes the folder and puts that version live
  (`liveReloadTarget`). A change whose base moved runs once more on the new
  version. `mergeQueue: false` keeps T-20b's direct path (its own test).
- **The queue's re-check is a Godot parse check** of the scripts that
  differ from the live game (`rebaseGate`). The lane's harness already ran
  build, playtest and reviewer on the change against its own base; on top
  of other lanes' merges, the code is what can break, and a full second
  gate run would double the model cost. A patch the world cannot load is
  still undone by T-20.
- **Lanes learn their files from their work.** Every merged file is claimed
  for the task's lane on the Board, so the call-out router (T-21) routes a
  call-out on that thing to that lane (history), not to the Director.
- **Lanes run side by side.** With the queue as the folder's only writer,
  the call-out router runs different lanes' tasks at the same time
  (`parallelLanes`), one at a time per lane.
- **Buddy change requests.** In the live world, a chat line that asks for a
  change ("make jumps higher") goes the call-out way with no object: the
  buddy asks `Send "make jumps higher" to the studio?`, then the Director's
  Call-outs lane, the queue and the world. The detector is a verb-first
  check [guess]; a Haiku router can replace it.
- **The party's own web build.** `LiveWorlds` exports each base build of a
  party's game to the web (`godot --export-release Web` on a copy, about
  5 s for a kit) and serves it at
  `/party-worlds/<party>/<128-bit key>/<base>/index.html` (`PartyGame.web`,
  additive). "Join world" opens it with `base=`; a restart-path change moves
  web players to the new base's page (`reload.gd` `_web_restart_js`), whose
  build is ready before they arrive (an auto-retry page covers the gap).
- **Kits hot reload.** The three kits register the Reload addon (after
  Net, before Persist), so a party's game made from a kit goes live.
- **The proof** is `make world-e2e` (CI job `world-e2e` in `ci`): the
  `npm start` wiring (`src/boot.ts`) with fake models and a scripted lane
  agent, real Godot everywhere else, three browsers. Not in docker compose:
  the image job already proves the image boots and runs worlds; the e2e
  needs a scripted lane agent the image does not ship.

Added in review: a game's merge queue serves one party at a time (the
party whose runs last used it); another party's runs on that game fail with
a clear reason while the first party has a run in flight on it. Web builds
are served for the base the world runs and the one before it only.

## Why

The spec's core promise is friends inside a running world watching it
change as they ask. Each piece existed (T-18 to T-25); this wires them so
one request travels from a buddy to every friend's screen, many lanes at
once, and survives a restart.

## Revisit

- A real per-party desktop build (Steam) needs the same export step.
- The parse check misses logic clashes between lanes; a cheap headless
  playtest of the merged tree could join it once costs are known.
