// T-34: every registered engine adapter passes the conformance suite.
// `npm test` runs the contract (no engine tools needed); `npm run test:godot`
// (BP_ENGINE_RUNTIME=1, GODOT set) also runs the runtime checks on real Godot.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../harness/src/checks.ts";
import { conformance } from "./conformance.ts";
import { godotEngine } from "./godot/adapter.ts";

const runtime = process.env.BP_ENGINE_RUNTIME === "1";

// Like the harness's and gates' real-Godot tests: GitHub runners have no unprivileged namespaces.
conformance(() => godotEngine({ allowUnisolated: true }), {
  goodGame: join(REPO_ROOT, "games/smoke"),
  breakGame: (dir) => writeFileSync(join(dir, "broken.gd"), "extends Node\n\nfunc _ready(:\n\tpass\n"),
  touchGame: (dir) => {
    const f = join(dir, "player.gd");
    writeFileSync(f, readFileSync(f, "utf8").replace("const IDLE_SPEED := 60.0", "const IDLE_SPEED := 75.0"));
    return "player.gd";
  },
  runtime,
});
