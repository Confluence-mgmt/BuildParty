# 0001: Stack and borrowed agent harness

- Status: accepted
- Date: 2026-12-17
- Decided by: Mike (Godot first, Claude only, borrow-first, Claude Code builds it)

## Context

BuildParty needs a real engine that can run headless in CI and in a live
world server, a real-time layer for 2 to 6 players, and an agent harness
that runs many Claude workers safely. Mike's rules: borrow first, no custom
models, Godot first with Roblox, Three.js and Unity adapters later.

## Decision

| Layer | Choice | Why |
|---|---|---|
| Engine | Godot 4.x, GDScript | Open source, headless runs and web export in CI, Summer's 18 templates and Genex plugin target it |
| Real-time rooms | Colyseus (TypeScript) plus Colyseus Godot GDExtension | MIT, room model fits parties, runs on Edgegap |
| Party service | TypeScript (Node) | Same language as Colyseus; shares types |
| Hosting | Edgegap | Pay per vCPU-hour; Unity Multiplay and Hathora shut down in 2026 |
| Models | Claude only: Opus (Director, Reviewer), Sonnet (workers), Haiku (buddy small talk, routing) | No custom models; quality from skills, folders and gates |
| Agent harness | **Borrow Genex Loop (MIT)**: lead plus workers, a worker copy per task, judge, health check, ProcessSandbox. Claude Code subagents inside each worker | Closest open match to our studio; avoids writing orchestration from scratch |
| Debug loop | OpenGame Debug Skill (Apache 2.0) | Error-signature protocol already proven on generated games |
| Godot control | Genex Godot plugin, Coding-Solo/godot-mcp (MIT) | Headless run-scene, screenshot, export |
| Skills and templates | Summer Engine skills and templates (MIT) | 140 skills including brainstorm-game (writes GameSoul.md) |

## How we borrow

- Borrowed code is copied into `vendor/<name>/` unchanged, pinned to a
  commit, with its license file and a row in `vendor/LICENSES.md`.
- Our changes live outside `vendor/` (wrappers, adapters). Changing
  `vendor/` needs a task file that allows it.
- Only MIT, Apache 2.0, BSD or similar permissive licenses. Anything else
  needs a new decision file.

## Consequences

- T3 vendors Summer and the Genex Godot plugin; T5 ports the Genex Loop.
- If the Genex Loop cannot run Claude Code workers cleanly, T5 records why
  in a new decision file and proposes the smallest own harness instead.
