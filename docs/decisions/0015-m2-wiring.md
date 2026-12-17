# 0015: M2 wiring (one party, every agent)

Status: accepted (T-15). Later tasks that depend on it: T-16 (feedback and
rollback on a built game), T-21 (call-outs), T-22 (server manager: real
builds per party), T-26 (three-friend live e2e).

## Decisions

1. **One gateway per room.** `PartyAgents` (`server/app/src/agents.ts`)
   implements T-10's `BuddyGateway` and owns the party's BuddyHub, Director
   and RealizeSession. The room stays agent-agnostic: it hands Board events
   to `onBoardEvents` in one serial chain after each action (so an agent's
   own actions never re-enter it mid-call), asks `routes(msg)` which client
   messages the agents own (`realize-vote`, `reject-plan`, `skip-wait`, and
   `approve-plan` and `claim-lane` while realize runs) and sends
   `session()` to every client after each change. Tests that do not need
   agents keep the stub gateway.
2. **Session is a server message, not Board state.** The Director stage,
   the open realize question with its votes and deadline, the style
   options, the answers, the plan approvals and the build status are the
   `session` message (protocol 2). The Board keeps only what must replay
   (cards, votes, lanes, tasks, phase, `gameSlug`). [guess] Cost: after a
   restart in realize the party waits until the host starts ideate again
   (PROGRESS follow-up). A new ideate starts a fresh round: the realize
   session, plan, answers and build of the last game are dropped.
3. **The hand-off is the GameSoul.md file.** Realize starts from every field
   the Director wrote (`ideateFromGameDir`): pitch, genre, core loop,
   mechanics, tone, scope and the Later list, not from the winning card's
   line. A leader's accepted add-on therefore reaches the plan
   (`server/app/tests/handoff.test.ts`).
4. **Model mode is one switch.** `BUILDPARTY_MODELS` = `live` (default when
   `ANTHROPIC_API_KEY` is set), `fake` (scripted, $0, used by CI and the
   e2e) or `none` (built-in fallbacks). Spend shares of the host's party
   budget: buddies 25% split over members (floor $0.25), Director 10%
   (floor $1), Art Director plus Producer 10% (floor $1), assets 5%.
   [guesses]
5. **Builds are dry until M3.** After approval the harness runs every task
   with the fake runner on a copy of `games/smoke` as the stand-in kit and
   `DryPlayBuilder` writes `/play/<slug>/` (a page listing tasks and gate
   results). A real builder (kit, gates, Web export, hosted link) replaces
   it behind the `PlayBuilder` interface.
6. **Files the Board shows are served by the party server.** Style frames at
   `/game-files/<slug>/.buildparty/style-frames/<file>.png` (slug and file
   checked, PNG only) and play pages at `/play/`.
7. **Acceptance is three browsers.** `app/web/tests/party-e2e` runs a host
   on desktop and two friends on phones against the real server with fake
   models, records a video per browser and a screenshot per step; it is the
   `party-e2e` job in the `ci` gate. The live twin is harness-live suite
   `party` (under $5, manual).
