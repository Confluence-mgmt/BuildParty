// T-34: every registered engine adapter passes the conformance suite.
// `npm test` runs the contract (no engine tools needed); `npm run test:godot`
// (BP_ENGINE_RUNTIME=godot, GODOT set) also runs the runtime checks on real
// Godot, and `npm run test:roblox` (BP_ENGINE_RUNTIME=roblox, the tools from
// tools/roblox/install.sh) on the real Roblox toolchain (T-35).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../harness/src/checks.ts";
import { conformance } from "./conformance.ts";
import { godotEngine } from "./godot/adapter.ts";
import { robloxEngine } from "./roblox/adapter.ts";

// "1" (T-34's spelling) means Godot; otherwise a comma list of engine ids.
const asked = (process.env.BP_ENGINE_RUNTIME ?? "").split(",").map((s) => (s.trim() === "1" ? "godot" : s.trim()));
const runtime = (id: string) => asked.includes(id);

// Like the harness's and gates' real-Godot tests: GitHub runners have no unprivileged namespaces.
conformance(() => godotEngine({ allowUnisolated: true }), {
  goodGame: join(REPO_ROOT, "games/smoke"),
  breakGame: (dir) => writeFileSync(join(dir, "broken.gd"), "extends Node\n\nfunc _ready(:\n\tpass\n"),
  touchGame: (dir) => {
    const f = join(dir, "player.gd");
    writeFileSync(f, readFileSync(f, "utf8").replace("const IDLE_SPEED := 60.0", "const IDLE_SPEED := 75.0"));
    return "player.gd";
  },
  runtime: runtime("godot"),
  // T-45: desktop exports need the desktop templates (~300 MB): godot/export-desktop/desktop.godot.test.ts tests them in the desktop-export CI job instead (BP_DESKTOP_EXPORT=1 runs this one too).
  ...(process.env.BP_DESKTOP_EXPORT === "1" ? {} : { skipExports: { desktop: "covered by godot/export-desktop/desktop.godot.test.ts (npm run test:desktop)" } }),
});

// T-35: the Roblox smoke place (Rojo project, Luau specs).
conformance(() => robloxEngine({ allowUnisolated: true }), {
  goodGame: join(REPO_ROOT, "games/_roblox/smoke"),
  breakGame: (dir) => writeFileSync(join(dir, "src/shared/Broken.luau"), "local x = (\nreturn x\n"),
  touchGame: (dir) => {
    const f = join(dir, "src/shared/Score.luau");
    writeFileSync(f, readFileSync(f, "utf8").replace("-- The label the client shows.", "-- The label the client shows (touched)."));
    return "src/shared/Score.luau";
  },
  runtime: runtime("roblox"),
});
