# Call-out router (T-21)

"That's not how I imagined it": a friend points at a thing in the live world
and says what's wrong; the router turns it into a task for the lane that owns
the thing. Decision 0021. The in-game picker is `games/_shared/callout/`; the
sheet is `app/web/party/src/components/CalloutSheet.tsx`.

| File | What |
|---|---|
| `src/route.ts` | `routeCallout(board, {objectId, scene, script}, memory)`: a live claim on the scene, then the script, then a remembered claim (`OwnershipMemory`), then an earlier call-out on the same bp_id, else the Director |
| `src/model.ts` | `draftCallout`: confirm line, task title, acceptance checks. `ClaudeCalloutModel` (Sonnet with the screenshot), `FakeCalloutModel`, `builtinDraft` |
| `src/router.ts` | `CalloutRouter`: `submit`, `wants`/`hear` (the caller's yes or no), `onBoardEvents`, `kick`, `worldUpdated`, `list` |
| `src/shots.ts` | `FileShotStore`: JPEG or PNG bytes only, at most 1 MB |

The flow: `submit` saves the screenshot and routes it. The caller's buddy
asks the confirm line. A yes adds the task (Board `addTask`, which keeps the
plan approved) in the lane, or in the Director's "Call-outs" lane. The lane
owner's buddy hears about it when a friend owns the lane. `run` (the lane's
agent: the harness in `server/app/src/agents.ts`) does the work, and on done
the caller hears "Fixed, take a look". With `waitForWorld`, that waits for
`worldUpdated()` (T-20's live reload).

Wiring: `PartyAgents` (server/app) makes one router per party. Route:
`POST /parties/:id/callouts` (server/app/src/callouts.ts).

## Tests

- `npm test`: routing (owned lane, unowned lane, unknown object), confirm,
  drop and re-ask, limits, waitForWorld, failed tasks, ready/kick, restart
  from the file, screenshots.
- `npm run test:godot` (needs `GODOT`): the acceptance check. A scripted
  call-out on a real kit (`scripts/ci/callout_check.py`, rendered under
  Xvfb) becomes a task in the right lane with the screenshot attached.
- `make callout-test` runs both.
