# server/livereload: hot reload into the live world (T-20)

Puts a merged change into a party's running world, without anyone leaving the
game. Decision: `docs/decisions/0020-hot-reload.md`. The game side is the
`Reload` autoload in `games/_shared/reload/`.

```ts
import { LiveReload } from "../livereload/src/index.ts";

const lr = new LiveReload({
  godot,                              // the pinned Godot (scripts/ci/install-godot.sh)
  workDir: "/data/livereload",        // builds, the live mirror, undo packs, snapshots
  patchDir: "/data/patches",          // served to clients
  patchUrl: (party, file) => `/patches/${party}/${file}`,
  host: gameManager,                  // start() and status()
  notice: (party, text) => gameManager.notice(party, text),
  statusLine: (party, line) => ...,
  failureLog: "/data/reload-failures.jsonl",
  // T-21: build the party's CalloutRouter with waitForWorld: true, then
  // "Fixed, take a look!" waits until the fix is in the running world.
  onUpdated: (party) => agentsFor(party).callouts.worldUpdated(),
});
const host = new LocalGameHost({ ..., reload: lr.hook() });
await lr.track(partyId, { gameSlug, dir: gameDir, version: "v1" });
// always start a tracked world on lr.version(partyId).base
await host.start({ partyId, gameSlug, version: "v1" });

// after a harness merge
runHarness({ ..., onMerged: ({ gameDir }) => lr.apply({ partyId, gameDir, version, who, task }) }, deps);
```

`apply()` returns `{ok, path: "none" | "live" | "restart", ms, buildMs,
files, reasons, lagging?, error?, rolledBack?}`.

| File | What |
|---|---|
| `src/diff.ts` | Runtime files changed, added, removed between two game trees |
| `src/classify.ts` | Live patch, restart or nothing, and why |
| `src/pack.ts` | `.pck` patches with `godot --export-pack` and a generated preset |
| `src/control.ts` | The game server's control folder (request, results, status) |
| `src/livereload.ts` | The orchestrator: versions, both paths, rollback, notices |

## Tests

`make livereload-test`: unit tests (`tests/classify.test.ts`), then
`tests/godot/reload.test.ts` with real Godot on a copy of the platformer kit:
the real `LocalGameHost`, T-22's `/play` proxy, 2 headless friends and a late
one. Live patch (speed 200 to 400, places and coins kept), a late joiner and
a failed download (both catch up), a crash restart (live patches loaded
again, once), restart path (an autoload change: new process, state
restored, clients back on the new build), a broken patch (rolled back, world
untouched, failure logged), a restart to a build that never listens and
one to a build that listens then dies (T-20c: both not ok, the old build
comes back from the snapshot with the same token). `tests/restart.test.ts`
(no Godot) checks when a restart counts as back: readiness plus a settle
window (decision 0020c), with a mocked host and the real merge queue. Outputs in
`build/livereload/`: `timings.json`, `shots/` (the late friend renders under
Xvfb), logs, notices.

## Not wired yet

The app server (`server/app`) does not create a `LiveReload` yet: it needs
per-party game builds (today every world runs the image's build), a route
serving `patchDir`, and the harness run for a party's lane tasks. See
`docs/PROGRESS.md`.
