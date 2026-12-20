// T-46 (M5 end to end, Roblox group): two friends' lane tasks on the obby kit
// run through the studio harness with the Roblox gates (T-37's non-visual
// gates over the RobloxAdapter checks: Selene, StyLua, luau-lsp, the Lune
// specs, the Rojo build, then the code-evidence reviewer and the merge), a
// broken change is stopped at the build gate and never merged, and the
// download is a real .rbxl place.
//
// Runs on the real tools only (BP_ENGINE_RUNTIME=roblox, the `roblox` CI job,
// `make roblox-test`); elsewhere it skips. The lane changes are scripted (dry,
// no model), as in the M3/M4 e2es. Picking Roblox in realize, the gallery's
// engine label and a remix keeping the engine run in the browser on the real
// party server: app/web/tests/m5-e2e/m5.e2e.spec.ts (the `m5-e2e` job).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { FakeJudge, FakeLead, FakeWorker } from "../../harness/src/fake.ts";
import { runHarness } from "../../harness/src/harness.ts";
import { nonVisualGates, RemoteTrustReviewer } from "../../gates/src/nonvisual.ts";
import { engineFor } from "../registry.ts";
import { robloxEngine } from "./adapter.ts";

const runtime = (process.env.BP_ENGINE_RUNTIME ?? "").split(",").includes("roblox");
const tmp = mkdtempSync(join(tmpdir(), "bp-m5-roblox-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const CONFIG = "src/shared/Config.luau";

/** A lane's change: Config.luau with one edit (the kit's "Where to add features"), as the worker writes it. */
function edit(game: string, from: string, to: string): string {
  const before = readFileSync(join(game, CONFIG), "utf8");
  assert.ok(before.includes(from), `Config.luau has ${JSON.stringify(from)}`);
  return before.replace(from, to);
}

const LAST_STAGE = "\t{ position = Vector3.new(0, 7, -61), size = Vector3.new(12, 1, 12) },\n";
const LAST_HAZARD = "\t{ position = Vector3.new(2, 6, -36), size = Vector3.new(2, 1, 2) },\n";

/** Ana's lane: a new finish pad 2 studs past the old one, 1 stud up (inside MAX_GAP and MAX_RISE). */
const anaStage = (g: string) => edit(g, LAST_STAGE, LAST_STAGE + "\t{ position = Vector3.new(0, 8, -75), size = Vector3.new(12, 1, 12) },\n");
/** Ben's lane: a block on the new pad, clear of its edges. */
const benHazard = (g: string) => edit(g, LAST_HAZARD, LAST_HAZARD + "\t{ position = Vector3.new(3, 9, -75), size = Vector3.new(2, 1, 2) },\n");
/** A broken change: a pad 27 studs past the last one, out of reach of default movement. */
const brokenStage = (g: string) =>
  edit(g, "\t{ position = Vector3.new(0, 8, -75), size = Vector3.new(12, 1, 12) },\n", "\t{ position = Vector3.new(0, 8, -75), size = Vector3.new(12, 1, 12) },\n\t{ position = Vector3.new(0, 9, -114), size = Vector3.new(12, 1, 12) },\n");

describe("T-46 Roblox group: obby kit, two lanes through the RobloxAdapter gate, .rbxl download", { skip: runtime ? false : "needs the Roblox tools (BP_ENGINE_RUNTIME=roblox)" }, () => {
  const game = join(tmp, "games", "sky-steps");
  // Unisolated like the adapter's own runtime tests: CI runners have no sandbox for check.sh (T-35).
  const adapter = robloxEngine({ allowUnisolated: true });

  it("the group's new game starts from the obby kit and is a Roblox game", async () => {
    const made = await adapter.newGame("obby", game);
    assert.ok(made.ok, made.detail);
    assert.equal(made.kit, "obby");
    // What realize writes when the group picks Roblox (T-34: plan.json's engine field).
    mkdirSync(join(game, ".buildparty"), { recursive: true });
    writeFileSync(join(game, ".buildparty", "plan.json"), JSON.stringify({ version: 1, engine: "roblox", lanes: [{ id: "l1", name: "Course", ownerId: "ana" }, { id: "l2", name: "Hazards", ownerId: "ben" }], tasks: [] }));
    assert.equal(engineFor(game).id, "roblox");
    const kit = adapter.kits().find((k) => k.slug === "obby");
    assert.ok(kit?.multiplayer, "the obby kit is listed as multiplayer");
  });

  it("the starting game passes the gate", async () => {
    const r = await adapter.build(game, join(tmp, "gate-0"));
    assert.ok(r.ok, `the kit as copied passes every step:\n${r.logTail ?? ""}`);
  });

  /** One lane task through the harness: a scripted worker (no model) writes the change, the Roblox gates judge it. */
  const lane = async (n: string, task: string, text: string) => {
    const checks = adapter.checks({ allowUnisolated: true });
    const reviewer = new RemoteTrustReviewer();
    const worker = new FakeWorker([(t) => t.write(CONFIG, text)]);
    const r = await runHarness(
      { gameDir: game, task, acceptance: [task], artifactsDir: join(tmp, `out-${n}`), workRoot: join(tmp, `work-${n}`), maxAttempts: 1 },
      { lead: new FakeLead(), worker, judge: new FakeJudge(), checks, gates: nonVisualGates(checks, { reviewer, engineLabel: adapter.label }) },
    );
    return { r, gates: r.attempts[0].gates!.map((x) => `${x.gate}:${x.skipped ? "skip" : x.ok}`) };
  };

  it("lane 1 (Ana: a new finish pad) passes every Roblox gate and merges", async () => {
    const { r, gates } = await lane("ana", "add a finish pad past the last one", anaStage(game));
    assert.equal(r.status, "passed", r.failureReport);
    assert.equal(r.merged, true);
    assert.deepEqual(gates, ["build:true", "playtest:skip", "reviewer:true", "merge:true"]);
    assert.ok(readFileSync(join(game, CONFIG), "utf8").includes("Vector3.new(0, 8, -75)"), "merged into the game");
  });

  it("lane 2 (Ben: a hazard on the new pad) passes every Roblox gate and merges", async () => {
    const { r, gates } = await lane("ben", "add a hazard block on the finish pad", benHazard(game));
    assert.equal(r.status, "passed", r.failureReport);
    assert.equal(r.merged, true);
    assert.deepEqual(gates, ["build:true", "playtest:skip", "reviewer:true", "merge:true"]);
  });

  it("a broken change (a jump out of reach) stops at the build gate and is not merged", async () => {
    const good = readFileSync(join(game, CONFIG), "utf8");
    const { r } = await lane("broken", "add another pad further on", brokenStage(game));
    assert.equal(r.status, "failed");
    assert.equal(r.merged, false);
    assert.equal(r.failedGate, "build", r.failureReport);
    assert.equal(readFileSync(join(game, CONFIG), "utf8"), good, "the game is unchanged");
    // The same refusal from the adapter's own full check, at the Lune specs.
    writeFileSync(join(tmp, "broken-config.luau"), brokenStage(game));
    const copy = join(tmp, "broken-copy");
    await adapter.newGame(undefined, copy, { standIn: game });
    writeFileSync(join(copy, CONFIG), readFileSync(join(tmp, "broken-config.luau"), "utf8"));
    const direct = await adapter.build(copy, join(tmp, "gate-broken"));
    assert.equal(direct.ok, false);
    assert.ok(direct.steps.filter((x) => !x.ok).some((x) => x.name === "roblox-test"), JSON.stringify(direct.steps));
  });

  it("the download is a real .rbxl place with both lanes in it", async () => {
    const out = join(tmp, "download");
    const r = await adapter.export(game, "rbxl", out);
    assert.ok(r.ok, r.detail);
    const place = join(out, "sky-steps.rbxl");
    assert.ok(existsSync(place), `no place file in ${readdirSync(out).join(", ")}`);
    assert.ok(statSync(place).size > 1000, "the place file is not empty");
    const bytes = readFileSync(place);
    assert.equal(bytes.subarray(0, 8).toString("latin1"), "<roblox!", "binary Roblox place format");
    // Read it back the way Roblox Studio would: Lune's roblox library opens the place (chunks are compressed).
    const reader = join(tmp, "read-place.luau");
    writeFileSync(
      reader,
      [
        'local fs = require("@lune/fs")',
        'local roblox = require("@lune/roblox")',
        'local process = require("@lune/process")',
        "local game = roblox.deserializePlace(fs.readFile(process.args[1]))",
        'local config = game:GetService("ReplicatedStorage"):FindFirstChild("Shared"):FindFirstChild("Config")',
        "print(config.ClassName)",
        "print(config.Source)",
      ].join("\n"),
    );
    const read = spawnSync(join(adapter.bin!, "lune"), ["run", reader, place], { encoding: "utf8", timeout: 60_000 });
    assert.equal(read.status, 0, read.stderr);
    assert.match(read.stdout, /^ModuleScript\n/, "Config is a ModuleScript in ReplicatedStorage.Shared");
    assert.ok(read.stdout.includes("Vector3.new(0, 8, -75)"), "Ana's pad is in the place");
    assert.ok(read.stdout.includes("Vector3.new(3, 9, -75)"), "Ben's hazard is in the place");
    assert.ok(!read.stdout.includes("Vector3.new(0, 9, -114)"), "the refused change is not");
  });
});
