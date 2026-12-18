# Live world

## What it does

Each party plays its game in a live shared world: one headless Godot game
server per party, which friends join from the web client ("Join world") on
phone or desktop, while the game keeps changing under them.

## On the Stage: HUD, toasts, call-out sheet (UI-5)

- **Play here** (and the play stage's big **Play**) puts the world on the
  Stage: full-bleed on phones, the rail hidden and the phase bar collapsed to
  **Back to party** on desktop. The frame gets T-26d's sandbox once PR 88
  lands (decision 0065).
- **HUD** (`components/play/PlayView.tsx`): friends' avatars in their seat
  colours (away ones dimmed) and who is building now (buddies on a `doing`
  task, by lane owner).
- **World toast** (`WorldToast` on UI-1's `Toast`): "Ana's buddy: jumps higher
  · v2+1 · live in 2.4 s." in the requester's colour, gone after 4 s; a failed
  update stays until dismissed. The host gets **Undo**, which opens the rewind
  confirmation for the latest save point ([playtest.md](playtest.md)).
- **Call-out sheet** (`CalloutSheet` on UI-1's `Sheet`): a bottom sheet with
  the screenshot and marker, big chips and "Say it your way"; T-21's capture
  and routing are unchanged.

## How it works

- Netcode: Godot's built-in WebSocket multiplayer behind the `Net` autoload
  (`games/_shared/net/`): `start_server`, `join`, `start_offline`, spawn and
  sync helpers, server authority. Colyseus is not used for games (see
  [architecture](../architecture.md)).
- Game servers: `server/gamehost/src/` (`GameHost` with a `local` adapter:
  port pool 9100-9199, memory and CPU caps, crash restarts; an `edgegap`
  adapter, off without `EDGEGAP_TOKEN`), `manager.ts` (idle stop after
  10 min), `proxy.ts` (`/play/:partyId` WebSocket proxy on the app's origin,
  signed member tickets), `godot-env.ts` (environment allowlist: game code
  never sees the app's secrets).
- Joining (T-24e): world tickets last 2 minutes. `Net.join` fetches a fresh
  one before every try (web: from the party page that opened the game,
  `app/web/party/src/lib/worldTickets.ts`; native: `--ticket-from`), waits
  15 s for auth, and retries once on a new ticket before showing an error.
  The `/play` proxy logs every close with a reason (`[gamehost] /play close
  ... reason="auth timeout"`): read it first when a friend cannot get in.
- Worlds bind `127.0.0.1`; the per-party web build is served at
  `/party-worlds/<party>/<key>/...` (`server/app/src/live.ts`).
- Decisions: [0018](../decisions/0018-m3-live-world.md),
  [0022](../decisions/0022-game-hosting.md),
  [0024d](../decisions/0024d-world-ticket-identity.md),
  [0024e](../decisions/0024e-join-reliability.md),
  [0026](../decisions/0026-live-world-e2e.md),
  [0026b](../decisions/0026b-game-secrets.md).

## How to test it

- `make mp-test`, `make gamehost-test` (real Godot), `make live-world-test`,
  `make world-e2e` (CI job: three browsers build live end to end).
  `deploy/worlds-check.sh` in the CI `image` job.

## Limits

- UI-5: the Stage frame is not sandboxed until T-26d (PR 88) lands (decision
  0065). A world that stops or crash-restarts sends players back to the party;
  they press Play again once it is up.

- A game tab whose party page was closed cannot rejoin after two minutes
  (no fresh ticket); reopen the world from the party page.
- All game servers run inside the one app container; Edgegap scale-out needs a
  token (not set).

## Borrowed from

Godot's high-level multiplayer API. Genex's Colyseus route was considered and
not taken for games (web export risk).

UI-5 (spec row 9): building inside the world while friends play (Spawn,
[spawn.co](https://www.spawn.co/)); UEFN live edit; one colour per friend on
avatars and toasts (Roblox Team Create,
[collaboration docs](https://create.roblox.com/docs/projects/collaboration)).
