# Role profiles (specialist workers)

Status: built and tested dry (T-53); **off by default** until the live A/B
(decision [0053](../decisions/0053-role-profiles.md)).

## What it does

The lead's plan can name a worker role per task. The worker then runs with
that role's profile: the generic gameplay programmer's prompt plus a
specialist section (checklist, required evidence), its skills and any extra
tools. Four specialists exist:

| Role | Picked for | Extra tools | Skills | Required evidence |
|---|---|---|---|---|
| `asset-scout` | new or different sprites, models, textures, fonts | asset `search`, `get`, `import` (T-52), `recolour` (UI-8) | art-direction | a frame showing the asset; library credits |
| `level-designer` | layout, platforms, encounters, pacing | none | game-feel | a reachability demo across the changed stretch; a frame |
| `audio-designer` | sound effects, music, volume, mix | asset `search`, `get`, `import` | audio-direction | a demo check on the sound node's `playing`; credits |
| `network-programmer` | what other friends see, sync, authority, rejoin | none | multiplayer (authority ideas only) | an offline demo on the authority's node; a sync note |

Anything else (mechanics, tuning, UI, bug fixes) stays with the generic
`gameplay-programmer`. Game Designer is folded into the lead: with roles on,
its prompt asks it to name the player goal a change serves and keep the core
loop readable.

## How it works

- Profiles: `server/harness/agents/<role>/AGENT.md` (front matter `extends`,
  `skills`, `tools`, `evidence`, `when`) and `examples.json` (3 dry example
  tasks each). `loadAgent` (src/agents.ts) inlines the base prompt first.
- Role step: `src/roles.ts`. `leadRoleBlock()` adds the role list (from each
  profile's `when:`) to the lead's prompt and a `role` field to its plan
  schema; `resolveRole()` falls back to the generic worker when the flag is
  off, the plan names no role, or the role is unknown; `roleSetup()` loads
  the profile, its tool names and MCP servers. The harness logs
  `[lead] ... | role: x` and `[worker] role x`.
- Asset tools: `assetServer(copyDir)` wraps (keyword search only, no Haiku re-rank, so no unmetered spend) T-52's tools
  (`server/assets/tools`) as an Agent SDK in-process MCP server
  (`mcp__assets__search|get|import`). The catalog opens lazily on first
  use; import writes only into the worker's copy, answers `res://` paths,
  and refuses private-only assets (strictest game use). Errors come back
  as tool errors, never a crash.
- Flag: `BP_ROLES=1` (read by `ClaudeLead` and `ClaudeWorker`). Off, the
  lead prompt, plan schema, worker prompt and tools are unchanged.

## How to test it

- Dry ($0): `cd server/harness && node --import tsx --test tests/roles.test.ts`
  (level task loads level-designer and no asset tools; asset task gets the
  asset tools; no role, blank, unknown, game-designer or flag off fall back
  to generic; the lead offers the role step only with the flag; every
  profile has checklist, evidence, hint and 3 examples; asset import writes
  into the copy). Part of `make harness-test`.
- Live A/B (paid, not run yet): see "A/B" below.

## A/B (the follow-up that decides which profiles stay)

The $0 gates replay (`make gates-replay-set`, T-93) cannot measure this: it
replays stored worker copies through the gates and never runs a worker
prompt. The A/B needs real workers:

1. Add 6 role-shaped eval tasks with hidden verifiers to `evals/worker/tasks/`
   on platformer and arena (open-world loses on CI CPU, T-94): at least one
   each for asset, level, audio and network. Most of today's 26 are
   mechanics and tuning, which the lead would route to the generic worker.
2. Run the same tasks twice: `make worker-eval TASKS=<the 6>` and
   `BP_ROLES=1 make worker-eval TASKS=<the 6>` (the env var reaches the
   lead and worker in `tools/worker-eval/src/engine.ts`). From CI this needs
   a `roles` input on `.github/workflows/worker-eval.yml` (protected path:
   list it in the follow-up task file first). About $10 to $15.
3. Per profile: keep it if its pass@1 beats generic at a cost within about
   25%; otherwise delete its folder and record why in
   docs/worker-eval-results.md and docs/spend-log.md.

## Limits

- Off by default; nothing in the party uses it until the A/B.
- The network programmer cannot run two clients: its convergence evidence
  is an offline demo plus a written sync note; the two-client check is the
  live world e2e. A `two_clients()` self-check tool is a follow-up if the
  profile survives.
- Required evidence is prompt-level: the harness's finish rule (clean
  `check()`, passing demo) is the same for every role, and the gates judge
  every role the same way.
- The asset tools need the catalog built (`npm run catalog -- build` in
  server/assets) and server/assets' dependencies installed; without them
  each call returns a tool error and the worker carries on.

## Borrowed from

- Profile shape (role prompt plus skills plus tools in one folder):
  Claude Code subagents (`.claude/agents/*.md` front matter) and Summer
  Engine's agent skills (MIT, vendored under `vendor/summer`).
- Asset tool names and flow (search, get, import): Summer Engine's asset
  tools, via T-52 (`server/assets/tools/spec.ts`).
- "Keep a role only if it wins": the research's RS-2 and Anthropic's
  "Building effective agents" advice to add agent complexity only when it
  measurably improves outcomes.
