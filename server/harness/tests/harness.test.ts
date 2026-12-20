// T-05 acceptance checks with fake models (no API key, no Godot).
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../src/fake.ts";
import { runHarness, unseeableCriterion, workerTask, type HarnessOptions } from "../src/harness.ts";
import { FPS_TEMPLATE, scratchGame, SMOKE } from "./helpers.ts";

function opts(g: ReturnType<typeof scratchGame>, extra: Partial<HarnessOptions> = {}): HarnessOptions {
  return { gameDir: g.game, task: "change the player speed to 2x", artifactsDir: g.out, workRoot: g.work, ...extra };
}

test("2x speed on a Summer template: worker copy, diff, checks, judge, merge", async () => {
  const g = scratchGame(FPS_TEMPLATE);
  const script = "scripts/player_controller.gd";
  const before = readFileSync(join(g.game, script), "utf8");
  const worker = new FakeWorker([
    (t, i) => {
      assert.notEqual(i.copyDir, g.game, "worker gets a copy, not the game");
      t.edit(script, "walk_speed: float = 5.0", "walk_speed: float = 10.0");
      t.edit(script, "sprint_speed: float = 8.0", "sprint_speed: float = 16.0");
      // Until the judge passes, the game itself is untouched.
      assert.equal(readFileSync(join(g.game, script), "utf8"), before);
    },
  ]);
  const checks = new FakeChecks();
  const r = await runHarness(opts(g), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks });
  assert.equal(r.status, "passed", r.failureReport);
  assert.equal(r.attempts.length, 1);
  assert.deepEqual(r.attempts[0].changedFiles, [script]);
  const diff = readFileSync(r.artifacts.diff!, "utf8");
  assert.match(diff, /-@export var walk_speed: float = 5\.0/);
  assert.match(diff, /\+@export var walk_speed: float = 10\.0/);
  assert.equal(checks.calls.length, 1);
  assert.equal(r.merged, true);
  assert.match(readFileSync(join(g.game, script), "utf8"), /walk_speed: float = 10\.0/);
  assert.ok(existsSync(join(g.out, "result.json")));
  assert.ok(!existsSync(g.work), "worker copies are cleaned up");
});

test("workers cannot write outside their copy", async () => {
  const g = scratchGame();
  const outside = join(g.root, "escaped.txt");
  const worker = new FakeWorker([
    (t) => {
      t.write("../../escaped.txt", "x");
    },
    (t) => {
      t.write(outside, "x");
    },
    (t) => {
      t.use("Bash", { command: `echo x > ${outside}` });
    },
  ]);
  const r = await runHarness(opts(g), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks() });
  assert.equal(existsSync(outside), false);
  assert.equal(worker.denied.length, 3);
  assert.equal(r.status, "failed");
  assert.ok(r.attempts.every((a) => a.outcome === "no_changes"));
  assert.equal(r.merged, false);
});

test("a change that breaks the headless import is rejected and never merged", async () => {
  const g = scratchGame();
  const worker = new FakeWorker([(t) => t.edit("player.gd", "extends Node2D", "extends Node2D\nfunc broken(:")]);
  const checks = new FakeChecks((copy) => (readFileSync(join(copy, "player.gd"), "utf8").includes("broken(:") ? "import" : undefined));
  const judge = new FakeJudge();
  const r = await runHarness(opts(g), { lead: new FakeLead(), worker, judge, checks });
  assert.equal(r.status, "failed");
  assert.equal(r.attempts.length, 3);
  assert.ok(r.attempts.every((a) => a.outcome === "checks_failed"));
  assert.equal(judge.calls.length, 0, "judge never runs on a broken build");
  assert.doesNotMatch(readFileSync(join(g.game, "player.gd"), "utf8"), /broken/);
  assert.match(worker.calls[1].feedback!, /Health checks failed \(import\)/);
});

test("judge is code-blind and returns a score and reasons from screenshot plus GameSoul", async () => {
  const g = scratchGame();
  mkdirSync(join(g.game, ".buildparty"), { recursive: true });
  writeFileSync(join(g.game, ".buildparty/GameSoul.md"), "# GameSoul\nA tiny red racer.\n");
  const marker = "SECRET_CODE_MARKER_123";
  const worker = new FakeWorker([(t) => t.edit("player.gd", "const SPEED := 240.0", `const SPEED := 480.0 # ${marker}`)]);
  const judge = new FakeJudge((i) => ({
    pass: true,
    score: 8,
    reasons: ["Sprite is red.", "Speed test passes."],
    criteria: i.acceptance.map((c) => ({ criterion: c, pass: true, reason: "seen in screenshot" })),
  }));
  const r = await runHarness(opts(g, { acceptance: ["The sprite is red"] }), { lead: new FakeLead(), worker, judge, checks: new FakeChecks() });
  assert.equal(r.status, "passed");
  const input = judge.calls[0];
  assert.deepEqual(Object.keys(input).sort(), ["acceptance", "gameSoul", "runLog", "screenshots", "task"]);
  assert.equal(JSON.stringify(input).includes(marker), false, "no code reaches the judge");
  assert.equal(input.screenshots.length, 1);
  assert.match(input.gameSoul!, /tiny red racer/);
  assert.deepEqual(input.acceptance, ["The sprite is red"]);
  assert.equal(r.verdict!.score, 8);
  assert.deepEqual(r.verdict!.reasons, ["Sprite is red.", "Speed test passes."]);
});

// T-54b changed the stuck rule: judge rejections are repaired (rounds 2 to 5
// continue round 1's copy) instead of 3 restarts from the base; still a hard cap.
test("stuck rule: an impossible task fails cleanly after 5 rounds (1 start, 4 repairs) with a report", async () => {
  const g = scratchGame();
  let n = 0;
  const worker = new FakeWorker([(t) => t.write(`try-${++n}.txt`, "x")]);
  const judge = new FakeJudge(() => false);
  const r = await runHarness(opts(g, { task: "make it a AAA MMO", maxAttempts: 9 }), { lead: new FakeLead(), worker, judge, checks: new FakeChecks() });
  assert.equal(r.status, "failed");
  assert.equal(r.attempts.length, 5, "never more than 5 rounds");
  assert.ok(r.attempts.every((a) => a.outcome === "judge_failed"));
  assert.deepEqual(r.attempts.map((a) => a.repairOf), [undefined, 1, 2, 3, 4]);
  assert.match(r.failureReport!, /after 5 attempt/);
  assert.match(worker.calls[2].feedback!, /judge rejected/);
  assert.equal(r.merged, false);
  assert.equal(existsSync(join(g.game, "try-1.txt")), false);
});

test("per-worker turn cap: a worker that runs past it is not merged", async () => {
  const g = scratchGame();
  const worker = new FakeWorker([(t) => (t.write("a.txt", "x"), { usage: { turns: 41, costUsd: 0.1 } })]);
  const r = await runHarness(opts(g, { caps: { workerTurns: 40 } }), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks() });
  assert.equal(worker.calls[0].caps.maxTurns, 40);
  assert.ok(r.attempts.every((a) => a.outcome === "budget_exceeded" && a.worker.stop === "max_turns"));
  assert.equal(r.merged, false);
});

test("per-worker spend cap: a worker that reports stopping on budget is not merged", async () => {
  const g = scratchGame();
  const worker = new FakeWorker([(t) => (t.write("a.txt", "x"), { stop: "max_budget" as const, usage: { turns: 3, costUsd: 0.5 } })]);
  const r = await runHarness(opts(g, { caps: { workerUsd: 0.5 } }), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks() });
  assert.equal(worker.calls[0].caps.maxUsd, 0.5);
  assert.equal(r.attempts[0].worker.stop, "max_budget");
  assert.notEqual(r.status, "passed");
  assert.equal(existsSync(join(g.game, "a.txt")), false);
});

test("task spend cap stops new attempts and is recorded in the result", async () => {
  const g = scratchGame();
  const worker = new FakeWorker([(t) => t.write("a.txt", String(Math.random()))], { costUsd: 0.4, turns: 5 });
  const r = await runHarness(opts(g, { caps: { taskUsd: 1, workerUsd: 0.6 } }), {
    lead: new FakeLead(undefined, { costUsd: 0.1, turns: 1 }),
    worker,
    judge: new FakeJudge(() => false, { costUsd: 0.1, turns: 1 }),
    checks: new FakeChecks(),
  });
  assert.equal(r.status, "budget_exceeded");
  assert.equal(r.attempts.length, 2);
  assert.ok(worker.calls[1].caps.maxUsd <= 0.4 + 1e-9, "second worker gets only what is left");
  assert.equal(r.cost.usd, 1.1);
  assert.deepEqual(r.cost.caps.taskUsd, 1);
  assert.equal(r.cost.byRole.worker.costUsd, 0.8);
});

test("not a game folder: clean error result", async () => {
  const g = scratchGame();
  const r = await runHarness(opts(g, { gameDir: g.root }), { lead: new FakeLead(), worker: new FakeWorker([() => {}]), judge: new FakeJudge(), checks: new FakeChecks() });
  assert.equal(r.status, "error");
  assert.match(r.error!, /not a Godot game folder/);
});

test("the repo's games/smoke is never touched by tests", () => {
  assert.equal(existsSync(join(SMOKE, "HARNESS_FAKE.txt")), false);
  assert.match(readFileSync(join(SMOKE, "player.gd"), "utf8"), /const SPEED := 240\.0/);
});

test("a verdict that says pass but fails or skips a criterion is not a pass", async () => {
  const g = scratchGame();
  // T-54b: each round changes the file (a repair round that changes nothing is not re-judged).
  const worker = new FakeWorker([(t, i) => t.write("a.txt", `x${i.attempt}`)]);
  const judge = new FakeJudge((i) => ({
    pass: true,
    score: 9,
    reasons: ["Looks fine overall."],
    criteria: [{ criterion: i.acceptance[0], pass: false, reason: "sprite is blue" }],
  }));
  const r = await runHarness(opts(g, { acceptance: ["sprite is red", "speed test passes"] }), { lead: new FakeLead(), worker, judge, checks: new FakeChecks() });
  assert.equal(r.status, "failed");
  assert.ok(r.attempts.every((a) => a.outcome === "judge_failed"));
  assert.equal(r.merged, false);
});

test("symlinks written by a worker are rejected before checks run", async () => {
  const g = scratchGame();
  const worker = new FakeWorker([(_t, i) => symlinkSync("/etc/passwd", join(i.copyDir, "data.txt"))]);
  const checks = new FakeChecks();
  const r = await runHarness(opts(g), { lead: new FakeLead(), worker, judge: new FakeJudge(), checks });
  assert.equal(r.status, "failed");
  assert.equal(checks.calls.length, 0);
  assert.match(r.attempts[0].feedback!, /Symlinks are not allowed/);
  assert.equal(existsSync(join(g.game, "data.txt")), false);
});

test("a verdict that repeats one criterion instead of covering all is not a pass", async () => {
  const g = scratchGame();
  const worker = new FakeWorker([(t) => t.write("a.txt", "x")]);
  const judge = new FakeJudge((i) => ({
    pass: true,
    score: 9,
    reasons: ["ok"],
    criteria: i.acceptance.map(() => ({ criterion: i.acceptance[0], pass: true, reason: "seen" })),
  }));
  const r = await runHarness(opts(g, { acceptance: ["sprite is red", "speed test passes"] }), { lead: new FakeLead(), worker, judge, checks: new FakeChecks() });
  assert.equal(r.merged, false);
  assert.equal(r.status, "failed");
});

test("acceptance criteria are matched by name, not count, after de-duplication", async () => {
  const { verdictPasses } = await import("../src/harness.ts");
  const crit = (c: string, pass = true) => ({ criterion: c, pass, reason: "" });
  const v = (criteria: ReturnType<typeof crit>[]) => ({ pass: true, score: 9, reasons: [], criteria });
  assert.equal(verdictPasses(v([crit("Sprite is red "), crit("speed test passes")]), ["sprite is red", "Speed test passes"]), true);
  assert.equal(verdictPasses(v([crit("sprite is red"), crit("something else")]), ["sprite is red", "speed test passes"]), false);
  assert.equal(verdictPasses(v([crit("sprite is red")]), ["sprite is red", "sprite  is red"]), true);
  assert.equal(verdictPasses(v([crit("sprite is red"), crit("anything")]), ["sprite is red", "Sprite is red"]), false);
  assert.equal(verdictPasses(v([]), []), false);
});

test("T-20: onMerged runs after the merge; a failed hot reload marks the run failed", async () => {
  const script = "scripts/player_controller.gd";
  const edit = () =>
    new FakeWorker([
      (t) => {
        t.edit(script, "walk_speed: float = 5.0", "walk_speed: float = 10.0");
      },
    ]);
  const calls: { gameDir: string; task: string; changedFiles: string[]; merged: boolean }[] = [];
  let g = scratchGame(FPS_TEMPLATE);
  const ok = await runHarness(
    opts(g, {
      onMerged: async (i) => {
        calls.push({ ...i, merged: /walk_speed: float = 10\.0/.test(readFileSync(join(i.gameDir, script), "utf8")) });
        return { ok: true };
      },
    }),
    { lead: new FakeLead(), worker: edit(), judge: new FakeJudge(), checks: new FakeChecks() },
  );
  assert.equal(ok.status, "passed", ok.failureReport);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.changedFiles, [script]);
  assert.equal(calls[0]!.merged, true, "the hook sees the merged game");

  g = scratchGame(FPS_TEMPLATE);
  const bad = await runHarness(opts(g, { onMerged: async () => ({ ok: false, error: "script kit/player.gd does not load" }) }), {
    lead: new FakeLead(),
    worker: edit(),
    judge: new FakeJudge(),
    checks: new FakeChecks(),
  });
  assert.equal(bad.status, "failed");
  // T-20b: the world rolled back, so the folder goes back to the live version too.
  assert.equal(bad.merged, false);
  assert.match(readFileSync(join(g.game, script), "utf8"), /walk_speed: float = 5\.0/, "merge undone");
  assert.match(bad.error ?? "", /hot reload into the live world failed: script kit\/player\.gd does not load/);
  assert.match(bad.failureReport ?? "", /hot reload/);

  g = scratchGame(FPS_TEMPLATE);
  let called = false;
  const off = await runHarness(opts(g, { merge: false, onMerged: async () => void (called = true) }), {
    lead: new FakeLead(),
    worker: edit(),
    judge: new FakeJudge(),
    checks: new FakeChecks(),
  });
  assert.equal(off.status, "passed");
  assert.equal(called, false, "no merge, no hot reload");
});

test("T-20b: a broken change followed by a good one: the good one goes live without the broken file", async () => {
  const script = "scripts/player_controller.gd";
  const g = scratchGame(FPS_TEMPLATE);
  const before = readFileSync(join(g.game, script), "utf8");
  // A tiny "world": what is live; a reload fails when the folder holds the broken marker.
  const live = new Map<string, string>([[script, before]]);
  const seen: string[][] = [];
  const onMerged = async (i: { gameDir: string; changedFiles: string[] }) => {
    const sent = [...new Set([...i.changedFiles, ...live.keys()])].filter((f) => existsSync(join(i.gameDir, f)) && readFileSync(join(i.gameDir, f), "utf8") !== live.get(f));
    seen.push(sent);
    if (sent.some((f) => readFileSync(join(i.gameDir, f), "utf8").includes("BROKEN"))) return { ok: false, error: `${sent.join(", ")} does not load` };
    for (const f of sent) live.set(f, readFileSync(join(i.gameDir, f), "utf8"));
    return { ok: true };
  };
  const run = (edit: (t: { edit: (f: string, a: string, b: string) => void; write: (f: string, s: string) => void }) => void) =>
    runHarness(opts(g, { onMerged }), { lead: new FakeLead(), worker: new FakeWorker([edit]), judge: new FakeJudge(), checks: new FakeChecks() });

  const broken = await run((t) => {
    t.edit(script, "walk_speed: float = 5.0", "walk_speed: float = 6.0 # BROKEN");
    t.write("scripts/new_enemy.gd", "extends Node # BROKEN\n");
  });
  assert.equal(broken.status, "failed");
  assert.equal(readFileSync(join(g.game, script), "utf8"), before, "changed file back to the live version");
  assert.equal(existsSync(join(g.game, "scripts/new_enemy.gd")), false, "added file removed again");

  const good = await run((t) => t.edit(script, "walk_speed: float = 5.0", "walk_speed: float = 10.0"));
  assert.equal(good.status, "passed", good.error);
  assert.deepEqual(seen.at(-1), [script], "only the good change is sent");
  assert.match(live.get(script)!, /walk_speed: float = 10\.0/);
});

test("T-20b: a hot reload hook that throws (no world for the party) does not crash the run", async () => {
  const script = "scripts/player_controller.gd";
  const g = scratchGame(FPS_TEMPLATE);
  const r = await runHarness(
    opts(g, {
      onMerged: async () => {
        throw new Error("party p1 has no tracked world (call track() first)");
      },
    }),
    { lead: new FakeLead(), worker: new FakeWorker([(t) => t.edit(script, "walk_speed: float = 5.0", "walk_speed: float = 10.0")]), judge: new FakeJudge(), checks: new FakeChecks() },
  );
  assert.equal(r.status, "passed", r.error);
  assert.equal(r.merged, true, "the merge stands; it goes live with the next world start");
  assert.match(readFileSync(join(g.game, script), "utf8"), /walk_speed: float = 10\.0/);
});

test("T-20b: undoing a merge leaves a file another change wrote since", async () => {
  const script = "scripts/player_controller.gd";
  const g = scratchGame(FPS_TEMPLATE);
  const r = await runHarness(
    opts(g, {
      onMerged: async (i) => {
        // Another lane writes the same file before this reload's verdict.
        writeFileSync(join(i.gameDir, script), readFileSync(join(i.gameDir, script), "utf8").replace("walk_speed: float = 10.0", "walk_speed: float = 12.0"));
        writeFileSync(join(i.gameDir, "extra.txt"), "other lane\n");
        return { ok: false, error: "does not load" };
      },
    }),
    {
      lead: new FakeLead(),
      worker: new FakeWorker([(t) => (t.edit(script, "walk_speed: float = 5.0", "walk_speed: float = 10.0"), t.write("added.gd", "extends Node\n"))]),
      judge: new FakeJudge(),
      checks: new FakeChecks(),
    },
  );
  assert.equal(r.status, "failed");
  assert.match(readFileSync(join(g.game, script), "utf8"), /walk_speed: float = 12\.0/, "the newer write stays");
  assert.equal(existsSync(join(g.game, "added.gd")), false, "this change's own untouched file goes");
  assert.equal(existsSync(join(g.game, "extra.txt")), true);
});

test("workerTask: the plan's mechanic flag decides whether the worker is told to write a demo", () => {
  const task = "Add a double jump";
  assert.equal(workerTask({ task }), task, "no task id: plain task");
  assert.equal(workerTask({ task, taskId: "P-03", mechanic: false }), task, "not a mechanic task: no demo asked");
  assert.match(workerTask({ task, taskId: "P-03", mechanic: true }), /This task adds or changes a mechanic: also write the input demo \.buildparty\/demos\/P-03\.json/);
  assert.match(workerTask({ task, taskId: "P-03" }), /If this task adds or changes a mechanic, also write the input demo \.buildparty\/demos\/P-03\.json/, "unknown: the old hint");
});

test("the mechanic flag reaches the gates", async () => {
  const g = scratchGame(SMOKE);
  const seen: (boolean | undefined)[] = [];
  const gates = { run: async (i: { mechanic?: boolean }) => { seen.push(i.mechanic); return { accepted: false, failedGate: "build" as const, reason: "stop here", gates: [], screenshots: [] }; } };
  await runHarness(
    opts(g, { task: "Add a double jump", taskId: "P-03", mechanic: true, maxAttempts: 1 }),
    { lead: new FakeLead(), worker: new FakeWorker([(t) => t.write("jump.txt", "x")]), judge: new FakeJudge(), checks: new FakeChecks(), gates } as never,
  );
  assert.deepEqual(seen, [true]);
});

test("unseeableCriterion: log lines, prints and test results are unseeable; screen criteria are not", () => {
  for (const a of [
    "The run log shows GUT tests test_x and test_y passing",
    "The run log contains the line \"Lantern Fox: player spawned at\" and no script errors",
    "Log says music started",
    "The game prints \"door 1 opened\"",
    "prints a line when the door opens",
    "The unit tests pass",
    "test_crate_moves_one_tile passes",
    "The console shows no warnings",
    "The game logs 'level complete'",
    "A message is printed when the level ends",
    "The test suite passes",
    "The test for undo passes",
    "stdout contains 'win'",
    "The debugger shows the door state",
    "The run log shows 'You win' on screen",
    "The log says the win banner appeared",
    "The tests pass and the score label shows 3",
    "Tests are green",
    "Running the tests shows 5 passed",
    "The door_opened signal is emitted",
    "The run log contains the line \"Lantern Fox: player spawned at\" and no script errors",
    "The script defines a speed variable",
    "speed is set to 400 in player.gd",
  ]) assert.equal(unseeableCriterion(a), true, a);
  for (const a of [
    "The input demo's screenshots show the crate on the plate and the door open",
    "The fox leaves paw prints in the snow",
    "A floating '+1 SCRAP' text is visible near the player",
    "The main screen is mostly in the style bible palette colours",
    "The game plays to the end of the playtest with no audio errors and no other errors",
    "The arcade console glows green",
    "The game console overlay in the corner shows HP",
    "The player can gut the fish at the table",
    "A Test Passed banner is shown",
    "The score text says 'Tests passed: 3' on screen",
    "The log line of trees fills the screen",
    "The arcade console shows a high score",
    "Godot output shows no errors",
    "The run log shows no script errors",
    "No errors in the log",
  ]) assert.equal(unseeableCriterion(a), false, a);
});

test("with the gates, criteria the lead adds about logs or tests are dropped; the caller's stay", async () => {
  const g = scratchGame(SMOKE);
  const caller = ["The input demo shows the door opening", "The run log shows the caller's own line"];
  const lead = new FakeLead((i) => ({
    summary: "s", steps: ["x"],
    acceptance: [...i.acceptance!, "The run log shows GUT test test_door passing", "The door is red in a screenshot"],
  }));
  const seen: string[][] = [];
  const gates = { run: async (i: { acceptance: string[] }) => { seen.push(i.acceptance); return { accepted: false, failedGate: "build" as const, reason: "stop", gates: [], screenshots: [] }; } };
  await runHarness(
    opts(g, { task: "door", taskId: "P-02", acceptance: caller, maxAttempts: 1 }),
    { lead, worker: new FakeWorker([(t) => t.write("d.txt", "x")]), judge: new FakeJudge(), checks: new FakeChecks(), gates } as never,
  );
  assert.deepEqual(seen, [[...caller, "The door is red in a screenshot"]]);
});

test("without the gates (judge reads the run log), lead criteria about tests stay", async () => {
  const g = scratchGame(SMOKE);
  const lead = new FakeLead(() => ({ summary: "s", steps: ["x"], acceptance: ["test_speed passes"] }));
  const judge = new FakeJudge();
  await runHarness(opts(g, { maxAttempts: 1 }), { lead, worker: new FakeWorker([(t) => t.write("d.txt", "x")]), judge, checks: new FakeChecks() });
  assert.deepEqual(judge.calls.at(-1)?.acceptance, ["test_speed passes"]);
});

// T-95 part 3: the plan contract on the harness path (party path behind BP_CONTRACTS).
const stop = { accepted: false, failedGate: "build" as const, reason: "stop", gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } };
const CONTRACT = { version: 1, promise: "the door opens", scenarios: [] };

test("T-95: deps.contracts writes the contract after the plan, before the worker, and the gates get it", async () => {
  const g = scratchGame(SMOKE);
  const order: string[] = [];
  const seen: unknown[] = [];
  const asked: { task: string; acceptance: string[]; base: boolean }[] = [];
  const contracts = async (i: { baseDir: string; task: string; acceptance: string[] }) => {
    order.push("contract");
    asked.push({ task: i.task, acceptance: i.acceptance, base: existsSync(join(i.baseDir, "project.godot")) && !existsSync(join(i.baseDir, "door.txt")) });
    return { contract: CONTRACT, usage: { costUsd: 0.1, turns: 3 } };
  };
  const gates = { run: async (i: { contract?: unknown }) => { seen.push(i.contract); return stop; } };
  const r = await runHarness(
    opts(g, { task: "worker text: door plus demo-first", contractTask: "open the door", taskId: "P-02", acceptance: ["The door opens"], maxAttempts: 1 }),
    { lead: new FakeLead(), worker: new FakeWorker([(t) => { order.push("worker"); t.write("door.txt", "x"); }]), judge: new FakeJudge(), checks: new FakeChecks(), gates, contracts } as never,
  );
  assert.deepEqual(order, ["contract", "worker"]);
  assert.equal(asked[0]!.task, "open the door", "the writer reads the player's words, not the worker's text");
  assert.ok(asked[0]!.acceptance.includes("The door opens"));
  assert.ok(asked[0]!.base, "the writer sees the unchanged game");
  assert.deepEqual(seen, [CONTRACT]);
  assert.deepEqual(JSON.parse(readFileSync(join(g.out, "contract.json"), "utf8")), CONTRACT, "kept with the artifacts");
  assert.ok(r.cost.byRole.lead!.costUsd >= 0.1, "the writer's spend counts against the task");
});

test("T-95: a contract writer that fails or throws leaves today's gates (no contract)", async () => {
  for (const contracts of [
    async () => ({ usage: { costUsd: 0, turns: 0 }, error: "the unchanged game did not build" }),
    async () => { throw new Error("boom"); },
  ]) {
    const g = scratchGame(SMOKE);
    const seen: unknown[] = [];
    const gates = { run: async (i: { contract?: unknown }) => { seen.push("contract" in i ? i.contract : "absent"); return stop; } };
    const r = await runHarness(
      opts(g, { task: "door", taskId: "P-02", maxAttempts: 1 }),
      { lead: new FakeLead(), worker: new FakeWorker([(t) => t.write("d.txt", "x")]), judge: new FakeJudge(), checks: new FakeChecks(), gates, contracts } as never,
    );
    assert.deepEqual(seen, ["absent"]);
    assert.equal(r.status, "failed", String(r.error));
    assert.ok(!existsSync(join(g.out, "contract.json")));
  }
});

test("T-95: a caller's own contract wins and the writer is never called; no deps.contracts = no contract", async () => {
  const g = scratchGame(SMOKE);
  let called = 0;
  const seen: unknown[] = [];
  const gates = { run: async (i: { contract?: unknown }) => { seen.push("contract" in i ? i.contract : "absent"); return stop; } };
  const deps = { lead: new FakeLead(), judge: new FakeJudge(), checks: new FakeChecks(), gates };
  await runHarness(
    opts(g, { task: "door", taskId: "P-02", maxAttempts: 1, contract: CONTRACT }),
    { ...deps, worker: new FakeWorker([(t) => t.write("d.txt", "x")]), contracts: async () => { called++; return { usage: { costUsd: 0, turns: 0 } }; } } as never,
  );
  const g2 = scratchGame(SMOKE);
  await runHarness(opts(g2, { task: "door", taskId: "P-02", maxAttempts: 1 }), { ...deps, worker: new FakeWorker([(t) => t.write("d.txt", "x")]) } as never);
  assert.equal(called, 0);
  assert.deepEqual(seen, [CONTRACT, "absent"]);
});

test("T-96: noContract (the starter plan's level-building Core loop task): the writer is never called", async () => {
  // Clean runs 5, 7 and 9: blind contracts for the Core loop fixed where things sit in a level the
  // worker had yet to build, and refused every attempt. That task keeps today's gates and the reviewer.
  const g = scratchGame(SMOKE);
  let called = 0;
  const seen: unknown[] = [];
  const gates = { run: async (i: { contract?: unknown }) => { seen.push("contract" in i ? i.contract : "absent"); return stop; } };
  await runHarness(
    opts(g, { task: "Core loop: make it playable", taskId: "P-02", maxAttempts: 1, noContract: true }),
    { lead: new FakeLead(), judge: new FakeJudge(), checks: new FakeChecks(), gates, worker: new FakeWorker([(t) => t.write("d.txt", "x")]), contracts: async () => { called++; return { usage: { costUsd: 0, turns: 0 } }; } } as never,
  );
  assert.equal(called, 0);
  assert.deepEqual(seen, ["absent"]);
});

test("T-95: with the merge queue (submit), the writer gets a real copy of the live game, not the version string", async () => {
  const g = scratchGame(SMOKE);
  const asked: { dir: string; game: boolean }[] = [];
  const submit = {
    async copyBase(dest: string) { cpSync(g.game, dest, { recursive: true }); return "v7"; },
    async enqueue() { return { ok: true, merged: true }; },
  };
  const contracts = async (i: { baseDir: string }) => {
    asked.push({ dir: i.baseDir, game: existsSync(join(i.baseDir, "project.godot")) });
    return { contract: CONTRACT, usage: { costUsd: 0, turns: 0 } };
  };
  const gates = { run: async () => stop };
  await runHarness(
    opts(g, { task: "door", taskId: "P-02", maxAttempts: 1, submit }),
    { lead: new FakeLead(), worker: new FakeWorker([(t) => t.write("d.txt", "x")]), judge: new FakeJudge(), checks: new FakeChecks(), gates, contracts } as never,
  );
  assert.equal(asked.length, 1);
  assert.notEqual(asked[0]!.dir, "v7");
  assert.ok(asked[0]!.game, `the writer's folder holds the game: ${asked[0]!.dir}`);
});
