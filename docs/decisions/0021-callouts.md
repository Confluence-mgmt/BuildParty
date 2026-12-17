# 0021: Call-outs from the live world (T-21)

Status: accepted (M3 wave 3). Revisit with voice call-outs, or when T-20's
live reload lands (it should call `worldUpdated()`).

## Decision

- **The game points; the party server decides.** The picker
  (`games/_shared/callout/`, copied into each kit's `addons/bp_callout/`)
  only finds the thing and takes a screenshot. It sends the node's `bp_id`,
  its scene and script files, the world position, a screen marker and a JPEG
  (at most 640 px wide) to the page around it. Routing, wording and tasks are
  server-side, so a game can't route a call-out or write a task.
- **Pick = physics, then nearest tag.** A point query in 2D, a camera ray in
  3D (areas and bodies), walking up to the nearest `bp_id`; else the nearest
  tagged node on screen within 56 px. Kits tag every pointable node (T-19).
  Entering the mode: C (desktop) or a still 0.6 s long-press (phone), so it
  never fights the game's own clicks, keys or touch stick.
- **Web transport is `postMessage` to the same origin.** "Play here" runs
  the world in an iframe in the party page, so the sheet opens over the game.
  A game in its own tab reaches a party tab of the same site through
  BroadcastChannel `bp-callout`. The page checks `event.origin` and every
  field, and the web picker names its world (the `server` from its page
  link), so a party tab drops call-outs from another party's world. Desktop: one WebSocket text message to `--callout-ws` (a desktop
  shell, later), or a file for CI.
- **The screenshot goes over HTTP, not the room socket.** `POST
  /parties/:id/callouts` (member or host token, 1.5 MB body limit, 3 per
  member then one per 3 s). Only real JPEG or PNG bytes are kept, served at
  `/callout-shots/<party>/<random id>.jpg`. The Colyseus socket stays at
  32 KB.
- **Routing: bp_id, then file, then lane.** A live Board claim
  (`claimPath`) on the scene, then the script, wins. The router also
  remembers every claim it saw, so a lane keeps owning its files after its
  task is done. Next comes an earlier call-out on the same bp_id. Nothing
  matched: the Director's "Call-outs" lane.
- **The caller confirms; that yes is the approval.** The caller's buddy asks
  one line ("Make the slime slower?"), read by T-16's consent reader. On a
  yes the task goes to the Board with the new `addTask` action, which keeps
  the plan approved (no second plan vote for one fix). Then the lane's agent
  runs it: the same harness runner as plan tasks, with the screenshot path in
  the task text. A friend who owns the lane hears about it from their buddy.
- **Words: Sonnet with the screenshot, checked.** The confirm line, title and
  2 to 4 acceptance checks come from `claude-sonnet-5-5` (vision). A bad or
  missing draft falls back to built-in wording from the chips. Budget: 5 % of
  the party budget, at least $0.50 [guess].
- **"Fixed, take a look"** comes when the task is done. With
  `waitForWorld` it waits until T-20 calls `worldUpdated()` after a live
  reload.

## Not done (follow-ups)

- No desktop shell listens on `--callout-ws` yet; desktop players use the web
  build for call-outs.
- Call-out tasks run one at a time. One that is waiting when the server
  restarts stays `todo` until the next build's `kick()`.
- Worlds are served from the app's own origin (T-22), so game code (written
  by agents from friends' words) runs same-origin with the party page, in the
  "Play here" frame and in the "Join world" tab alike, and could read the
  page's tokens. The world filter above stops honest mix-ups only. Fix: serve
  `/worlds/` from a separate origin (needs a deploy change), then sandbox the
  frame and check `event.source`.
- Builds and call-out fixes share the game folder: a build waits for the
  running call-out fix, and no call-out fix starts during a build.
- Voice call-outs (out of scope).
