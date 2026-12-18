# T-34: engine adapter interface (Godot first, no behaviour change)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-34. Allowed protected paths: none.
Wave 1. Start after M4 T-33 merges, because this refactors server/harness. Runs in parallel with T-39, T-40, T-42.

Files you own:

- server/harness/ (the engine-facing code)
- server/engines/ (new)
- server/engines/godot/

Files to stay out of: server/obs/, server/backup/, app/web/legal/ and docs/legal/ (the other wave-1 tasks).

## Do

1. Copy /mnt/project-files/build-process/m5/DECISION.md to docs/decisions/<next free number>-m5-engines-prelaunch.md.
2. Define the `EngineAdapter` interface in server/engines/types.ts, as listed in the DECISION. Each capability declares whether it is supported, so the harness and gates can skip unsupported steps (for example, no screenshot on Roblox).
3. Move every Godot-specific call (import, GUT tests, web export, screenshot, run-scene, .pck patches) behind server/engines/godot/. The harness, gates, livereload hooks and studio pipeline call only the interface.
4. Add an engine field to GameSoul and plan.json, defaulting to "godot". Old files without the field still load.
5. Write an adapter conformance test suite (server/engines/conformance.test.ts) that any adapter must pass, with capability-aware skips. Godot passes it.

## Done when

- `ci` is green with no changes to the behaviour of existing tests: every M1 to M4 test passes unchanged.
- The conformance suite passes for Godot.
- PROGRESS.md marks T-34 done.

## Coordination (from the orchestrator)

- T-26b (PR 68) and T-26c put every Godot launch behind one launcher
  (`server/sandbox` `runGodot`) with a lint that blocks direct spawns. The
  GodotAdapter never spawns Godot itself: it calls the existing launchers,
  and whichever of T-26c and T-34 merges second rebases onto the other.
- T-33 added a Godot launch in `server/app/src/webbuild.ts` (gallery web
  export): it goes behind the adapter too.
