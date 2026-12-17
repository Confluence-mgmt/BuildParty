<!-- Copied from Buildparty build spec v1 (https://claude.ai/artifact/U22ybTTqaX72bed1xQwa3w) on 2026-12-17. This file is the source of truth in the repo; change it only in a task that names it. -->

# Buildparty build spec v1

2026-12-17 · Mike

Buildparty lets 2 to 6 friends ideate, realize and implement a game together, each with their own AI buddy, then play it together on hosted servers. This spec starts from what each person sees and does, then works back to the services, agents and code. It is written to be executed by Claude Code, milestone by milestone.

## North star and principles

The north star is “the Minecraft of making games”: a group of friends builds a game inside a running world they share, then plays it together, then comes back tomorrow to keep going.

1. **Built around the creation cycle.** Every session moves through ideate, realize and implement, then play. Each step works for the group, not just one person.
2. **Everyone has a buddy.** Each person talks to their own AI buddy, in their own language and on their own device. Buddies pass ideas between friends and speak up for their person when the group decides something.
3. **Something playable from minute 0.** Every game starts from a genre kit that already runs and already has multiplayer wired in.
4. **Build inside the world.** Changes stream into the running shared game, so friends see the build happen and call out problems on the spot.
5. **Quality climbs a ladder.** Greybox first, then a stylized kit, then custom AI art locked to a style bible, then pro assets. Slop is a choice the group makes, never the default.
6. **Borrow first.** We write custom code only where nothing usable exists. Section 4 lists every borrowed piece and its license.
7. **Real engines, real exports.** Godot first, then Roblox, Three.js and Unity. A game made here can always leave as a normal engine project.
8. **No custom models.** We ride Claude and the best asset APIs. Quality comes from skills, folder structure, gates and playtesting.
9. **Hosted play.** Friends never touch localhost. Every game gets a hosted play link and, when the group wants, a persistent world server.
10. **Monetization is parked.** Pricing gets decided after this spec is built and costs are measured.

## The session, step by step

Every session runs the group’s creation cycle: **ideate together, realize together, implement together**, then play and keep. Each person talks only to their own buddy agent (voice or text, phone or PC). Buddies talk to each other and to the Director through the shared Board.

### 0. Start a party

- Host opens Buildparty, picks **New game**, **Continue a world** or **Remix a public game**, and shares an invite link (Discord, text).
- Friends join from a browser or phone with no install. Each gets a buddy with a name and voice; the buddy says hi and asks one warm-up question (“What’s a game you all loved playing together?”).
- Host picks the **group mode** (changeable any time):
  - **Everyone pitches**: each friend pitches, the Director merges, the group votes.
  - **One leader** (e.g. Nelson leads): the leader’s buddy runs the brief; the others’ buddies collect add-ons and objections and bring them to the leader.
  - **Inspire us**: nobody has an idea; the Director offers vibe chips, then 3 pitch cards.

### 1. Ideate together (about 5 to 15 min)

- Each buddy interviews its person privately with the brainstorm flow (borrowed from Summer’s brainstorm-game skill): one sentence first, then 4 reference vibes if they freeze, genre anchor, core loop, max 3 mechanics.
- Buddies post each pitch to the Board as a card (title, one line, reference games, sketch or mood image).
- The Director clusters the cards, names overlaps and conflicts (“Ana wants cozy, Mike wants PvP: a cozy base with PvP raids?”), and offers 2 or 3 merged pitches.
- The group votes with a quick tap. Ties go to the leader in leader mode, otherwise a runoff.
- Output: **GameSoul.md**, a one-page brief (pitch, core loop, 3 mechanics, tone, scope, player count, platforms).

### 2. Realize together (about 10 to 20 min)

- Guided question flow, one question at a time, each with a recommended default and why: genre kit (template), camera and controls, art style (3 generated style frames to vote on), audio mood, multiplayer shape (co-op, versus, sandbox), target (Steam PC, mobile, web).
- The Art Director turns the winning frames into a **style bible** (palette, shapes, references, do and don’t). Every asset agent must follow it.
- The Producer splits the game into **lanes** (e.g. combat, world, UI, audio) and proposes owners. Each friend claims one or more lanes or stays a playtester. Unclaimed lanes go to the Director.
- The plan is shown as a short task board; the group approves it. Nothing gets built before approval.

### 3. Implement together (sprints of about 20 to 60 min)

- The live world server starts from the genre kit. Everyone is in the world as a player from minute one and watches it change.
- Each friend directs their lane through their buddy (“make the slime jump higher and leave goo”). Buddies hand tasks to specialist agents; each change lands in a worker copy, passes checks, then hot-reloads into the live world.
- **Call-outs**: anyone can point at something in the world and say “that’s not how I imagined it”. The buddy captures a screenshot, position and object id, and routes it to the agent that owns that lane.
- Gates before a change goes live: build check, automated playtest run, Reviewer pass against GameSoul and the style bible, then the merge queue. Failed changes never reach the shared world.
- Conflicts: file claims on the Board; if two lanes touch the same thing, the Director asks both owners which version wins.
- The Board shows a live status line per agent (“Combat: adding goo trail, 70%”).

### 4. Play together

- At any time the host hits **Playtest**: the build is frozen as a version and hosted for the party (a cloud room, not localhost).
- After a round, each buddy asks its person one or two quick questions (fun 1 to 5, what to change). The Director turns the notes into the next sprint’s tasks.

### 5. Keep and remix

- The world persists: save, version history, and “continue tomorrow”. Every version can be rolled back.
- Publish to a gallery (public or friends only). Public games show their **recipe**: GameSoul, style bible, prompts and assets.
- Anyone can **remix** a public game as a base, the way a group starts from someone’s Minecraft world; the remix keeps a credit link.
- Export: Godot project download; Steam build pipeline later.

## Edge cases

| Case | What happens |
|---|---|
| Solo player | Same flow; the Director plays the “other friends” role in ideation and offers counter-pitches. |
| Friend joins mid-session | Their buddy gives a 30-second catch-up from the Board and offers open lanes or playtester. |
| Friend leaves | Their lanes pause; the Director asks the host to reassign or keep them for later. |
| Two friends ask for opposite changes | Lane owner wins inside their lane; across lanes the Director asks both, then the leader or a vote decides. |
| A change breaks the game | It fails a gate and never reaches the live world; the buddy explains in plain words and offers a fix or rollback. |
| Live world crashes | Server restarts from the last good version; players rejoin automatically. |
| Scope creep (“add an MMO”) | Producer flags it against GameSoul scope and offers a smaller version or a later sprint. |
| Copying a named game or real IP | Director declines and offers an original take; asset and prompt filters apply. |
| Cost runaway | Host plan sets a budget; buddies show cost before big asset jobs; heavy jobs queue. |
| Kids or mixed ages | Host sets a content level for the party. |
| Mobile only | Phone players get voice and tap UI; call-outs by tapping the screen. |
| Remixed game deleted by its owner | Remixes keep their own copy; the credit link shows “original removed”. |

## Borrow vs build

Borrow-first. Licenses checked on the repos.

| Piece | Borrow from | License | Verdict |
|---|---|---|---|
| Question flow and brief | Summer brainstorm-game skill (writes GameSoul.md); Astrocade chips and pitch cards (pattern only); BMAD game-concept and game-design-doc workflows; spec-kit clarify step | MIT | **Borrow**, adapt for groups |
| Genre kits | Summer’s 18 Godot templates; OpenGame genre modules (Phaser, pattern only) | MIT; Apache 2.0 | **Borrow** |
| Game-dev skills | Summer’s 140 skills; obra/superpowers process skills | MIT | **Borrow** |
| Agent harness | Genex Loop (lead plus workers, worker copies, judge, health check, ProcessSandbox); Claude Code subagents | MIT | **Borrow** |
| Debug loop | OpenGame Debug Skill (error signature protocol) | Apache 2.0 | **Borrow** |
| Godot control | Genex Godot plugin (headless run-scene, screenshot, export); Coding-Solo/godot-mcp | MIT | **Borrow** |
| Real-time rooms | Colyseus server plus Colyseus Godot GDExtension | MIT | **Borrow** |
| Hosting | Edgegap game servers | Paid | **Buy** |
| Assets | Genex asset router pattern; Meshy or Tripo (3D), Uthana (animation), ElevenLabs (voice, SFX), GPT Image or FLUX schnell (2D), UniRig (rigging) | APIs; MIT or Apache open models | **Buy and borrow** |
| Party layer (Board) | Summer Board protocol, visible in its MIT skills; backend closed | Protocol MIT | **Build**, same protocol shape |
| Buddy per person and idea relay | Nothing open does this | n/a | **Build** (our edge) |
| Live world with hot reload | Spawn, Gessa, UEFN Live Edit do it, all closed | Closed | **Build** on Godot plus Colyseus |
| Gallery, recipe and remix | Tesana and Astrocade patterns | Closed | **Build** |

## Architecture

```text
Friends (browser / phone / desktop)
   |  voice + text            |  play
   v                          v
Buddy agents (1 per person)   Live world client (Godot web/desktop)
   |                          ^
   v                          |  state sync (Colyseus)
Party service: Board, votes, lanes, claims, call-outs
   |
   v
Director + Producer  --->  Studio harness (Genex-style Loop)
                             lead + workers in sandboxes
                             specialist agents (folders + skills)
                             asset router -> 3D/2D/audio APIs
   |
   v
Gates: build check -> headless playtest -> Reviewer judge -> merge queue
   |
   v
Game repo (git, .buildparty/)  --->  Hot reload into live world server
                                       (headless Godot + Colyseus room on Edgegap)
   |
   v
Versions, saves, gallery, recipe, remix
```

- **Clients**: Godot web export in the browser (phones included) or desktop build; a thin web shell holds voice, chat and the Board.
- **Party service**: our own backend (TypeScript), modeled on Summer Board’s protocol: cards, tasks, lanes, file claims, live status lines.
- **Studio harness**: Genex Loop pattern with Claude Code workers; each worker edits its own copy and merges only after gates.
- **Live world server**: headless Godot plus a Colyseus room per party, hosted on Edgegap; accepts hot-reloaded scenes and scripts from the merge queue.
- **Engine adapters**: Godot first; Roblox, Three.js and Unity adapters plug in at the harness layer later (Genex has plugins for each).
- **Storage**: git per game, object storage for assets and saves, a database for parties, members and the gallery.

## Agent studio

Every agent is a folder: `AGENT.md` (role, inputs, outputs, rules), `skills/`, `checklists/`, `examples/`. Quality comes from these folders and the gates, not custom models. Claude Opus for the Director and Reviewer, Sonnet for workers, Haiku for buddy small talk and routing.

| Role | Does | Borrowed skills |
|---|---|---|
| Buddy (one per person) | Talks to its person, interviews, relays ideas, captures call-outs, explains results | brainstorm-game, collaborative protocol (“May I...?”) |
| Director | Merges pitches, keeps GameSoul, settles conflicts, owns unclaimed lanes | brainstorming, writing-plans |
| Producer | Lanes, task board, scope, budget | writing-plans, BMAD workflows |
| Game Designer | Core loop, mechanics, tuning, feel | game-feel, design-gameplay-system |
| Art Director | Style frames, style bible, asset review | art-direction |
| Gameplay Programmer | GDScript, scenes, systems | Genex godot.md, templates |
| Network Programmer | Colyseus rooms, sync, authority | multiplayer, multiplayer-state, godot-multiplayer |
| Asset Maker | 2D, 3D, rigging, animation via the asset router | character-model, text-to-motion, auto-rigging |
| Audio Designer | Music mood, SFX, voice lines | audio-direction, sound-effect, voice-line |
| Level Designer | World layout, encounters | templates, voxel sandbox |
| Playtester | Headless runs, screenshots, bot play, fun notes | agent-playtesting, multiplayer-testing |
| Reviewer (judge) | Code-blind check against GameSoul and style bible from screenshots and frames | Genex judge, verification-before-completion |
| Debugger | Error signatures and repairs | OpenGame Debug Skill |

## Project layout and data model

Each game is a git repo the platform manages for the party:

```text
game/
  .buildparty/
    GameSoul.md        # the brief
    style-bible.md     # art rules
    board.json         # cards, tasks, lanes, claims
    party.json         # members, mode, buddies, budget
    recipe.json        # what a remix shows
    history/           # call-outs, playtest notes, votes
  agents/<role>/       # AGENT.md, skills, checklists
  project.godot
  scenes/  scripts/  assets/  server/   # server = Colyseus room
  tests/               # headless playtests
```

Core records: **Party** (host, members, mode, plan), **Member** (person, buddy, lanes), **Card** (pitch or idea, votes), **Task** (lane, owner agent, status, gate results), **Callout** (who, screenshot, position, object id, routed to), **Version** (commit, build id, playable URL), **Game** (visibility, recipe, remix parent).

## Play and hosting

| Step | How | Rough cost |
|---|---|---|
| Live build world | One cloud VM per active party runs headless Godot plus the Colyseus room; clients join from browser (Godot web export) or desktop | about $0.07 per vCPU-hour on Edgegap |
| Playtest rooms | Frozen version on Edgegap; relay for small groups | relay 100 CCU about $8/month |
| Persistent world | Saves in object storage; server sleeps when empty, wakes on join | cents per month |
| Always-on server (higher plans) | Edgegap private fleet | 4-vCPU host about $79/month |
| Shipped Steam game | Steam Datagram Relay or EOS P2P | free |

Plan tiers set hours of hosted play and always-on worlds (numbers later). Avoid Unity Multiplay and Hathora, both shut down in 2026.

## Build plan for Claude Code

| Milestone | Done when | Main borrowed parts |
|---|---|---|
| M0 Repo and harness | Monorepo, agent folders, Genex-style Loop running Claude Code workers in sandboxes | Genex, superpowers |
| M1 Solo Godot loop | One person ideates, picks a kit, plays a working game at a hosted URL | Summer skills and templates, Godot MCP, OpenGame Debug |
| M2 Party and buddies | 2 to 5 people, a buddy each, Board, group modes, votes, GameSoul | Summer Board protocol shape |
| M3 Live world | Changes hot-reload into a shared hosted world; call-outs; gates; merge queue | Colyseus, Edgegap |
| M4 Keep and remix | Persistence, versions, gallery, recipe, remix | own |
| M5 Roblox adapter | Same flow outputs a Roblox place | Genex Roblox plugin |
| Later | Three.js and Unity adapters, Steam pipeline, mobile | Genex plugins |

First Claude Code tasks: set up the monorepo; vendor Summer skills and templates with license notices; port the Genex Loop and Godot plugin; wire headless run and screenshot; build the solo question flow; add Reviewer and Playtester gates; deploy one web build to a hosted URL. How to run the Claude Code build itself is a separate discussion.

## Open questions

1. Hands-on testing of SEELE, Summer and Astrocade past sign-in needs Mike to buy and sign in; until then we rely on public flows, docs and reviews.
2. Voice stack for buddies: real-time voice API or push-to-talk?
3. Godot web export limits for 3D on phones; heavy 3D may need desktop.
4. Plan tiers and hosting hours (parked with monetization).
5. Content rules for remixing and IP checks.
6. Final product name (“Buildparty” is a placeholder).

## Sources

- Summer Engine repo (MIT): <https://github.com/summerengine/summer>
- Genex desktop (MIT): <https://github.com/genex-games/genex-desktop>
- OpenGame (Apache 2.0): <https://github.com/leigest519/OpenGame>
- Godot MCP (MIT): <https://github.com/Coding-Solo/godot-mcp>
- Colyseus: <https://github.com/colyseus/colyseus>
- BMAD game dev studio: <https://github.com/bmad-code-org/bmad-module-game-dev-studio>
- spec-kit: <https://github.com/github/spec-kit>
- obra/superpowers: <https://github.com/obra/superpowers>
- Edgegap pricing: <https://edgegap.com/pricing>
- SEELE <https://www.seeles.ai> ; Astrocade <https://www.astrocade.com> ; Tesana <https://tesana.com> ; others linked in briefing v3
