# T-21: call-outs ("that's not how I imagined it")

- Wave: M3 wave 3 (with T-20, T-24b) · Depends on: T-15, T-19, T-22 · Milestone: M3
- Allowed protected paths: none

## Goal

Anyone in the world can point at something, say what's wrong, and it
becomes a task for the agent that owns that part of the game.

## Files

- `games/_shared/callout/` (new): the in-game picker, copied into each kit's
  `addons/bp_callout/` by `scripts/game/sync_callout.py`; one line in each
  kit's `kit/world.gd` adds it; pick tests in each kit's `tests/`
- `server/agents/callout/` (new): the call-out router (route, confirm,
  draft, task, notify, "Fixed")
- `app/web/`: the call-out sheet, "Play here", the Board's call-outs list
- Small additive changes: `packages/protocol` (call-out request, session
  `callouts`), `packages/board` (`addTask`, which keeps the plan's
  approval), `server/app/` (call-out routes, wiring in `PartyAgents`),
  `Makefile` (`callout-test`), `scripts/ci/callout_check.py`
- `docs/decisions/0021-callouts.md`

## Do

1. In game (`games/_shared/callout/`): a long-press on touch or a hotkey on
   desktop enters call-out mode. A tap or click picks a node, via a raycast
   in 3D or a point query in 2D, and the node's `bp_id` (T-19). The game
   captures a screenshot, the world position and the object id, and sends
   them to the client shell (JavaScriptBridge on web, a WebSocket message on
   desktop).
2. Client shell: a call-out sheet that shows the screenshot with a marker,
   takes a text box or quick chips ("too fast", "wrong color", "too big",
   "broken"), and sends a Callout.
3. Routing (`server/agents/callout`): map bp_id, then scene file, then lane,
   using the claims and lanes on the Board (`packages/board` claimPath). The
   router:
   - asks the caller's buddy to confirm in one line ("Make the slime
     slower?");
   - creates a Task with acceptance checks drafted from the text and
     screenshot (claude-sonnet-5-5, vision);
   - assigns the task to the lane's agent, and if the lane is owned by a
     friend, notifies that friend's buddy.
   Unmapped objects go to the Director.
4. A Board view of open call-outs, each with its thumbnail and status,
   linked to its task. When the task merges and the live world updates
   (T-20), the caller's buddy says "Fixed, take a look".
5. Tests:
   - Pick tests in a kit (2D and, if available, 3D).
   - Routing tests with mocked models: an owned lane, an unowned lane, and
     an unknown object.
   - A Playwright test of the call-out sheet.

## Acceptance checks

- `ci` green. A scripted call-out on a kit object becomes a task in the
  right lane with a screenshot attached.
- PROGRESS.md updated; T-21 done.

## Out of scope

Voice call-outs (later), automatic fixing without a task.
