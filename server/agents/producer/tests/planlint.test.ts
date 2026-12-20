// T-47 plan lint (items 7, 8, 8b): every acceptance check names the evidence
// the reviewer judges it from, invisible checks are rewritten or rejected,
// tasks stay small, and party harness calls carry the plan's mechanic flag.
// Mocked models only.
import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DIRECTOR } from "@buildparty/protocol";
import { boardTaskId, HarnessAdapter, type HarnessCall } from "../src/adapter.ts";
import { classify, harnessAcceptance, LIMITS, lintPlan, PRODUCER_RULES, type CheckRewriter, type RewriteItem } from "../src/planlint.ts";
import { fromDraft, Producer, validatePlan, type PartyPlan, type ProducerModel, type SplitDraft } from "../src/producer.ts";
import { FRIENDS, TestLink } from "./helpers.ts";

function plan(tasks: PartyPlan["tasks"]): PartyPlan {
  return {
    version: 1, game: "games/x", gameSoul: ".buildparty/GameSoul.md", styleBible: ".buildparty/style-bible.md",
    kit: { slug: "mp-platformer", policy: "multiplayer", setup: "true" }, revision: 1,
    lanes: [
      { id: "player", name: "Player", focus: "The hero", ownerId: "m1" },
      { id: "world", name: "World", focus: "The level", ownerId: DIRECTOR },
      { id: "audio", name: "Audio", focus: "Sound", ownerId: DIRECTOR },
    ],
    tasks,
  };
}

const task = (id: string, laneId: string, acceptance: string[], extra: Partial<PartyPlan["tasks"][number]> = {}): PartyPlan["tasks"][number] => ({
  id, laneId, title: `Task ${id}`, task: `Do the ${id} change.`, acceptance, dependsOn: id === "P-01" ? [] : ["P-01"], ...extra,
});

class Rewriter implements CheckRewriter {
  calls: RewriteItem[][] = [];
  constructor(private map: Record<string, string | null>) {}
  async rewriteChecks(items: RewriteItem[]) {
    this.calls.push(items);
    return items.map((i) => ({ taskId: i.taskId, criterion: i.criterion, rewritten: this.map[i.criterion] ?? null }));
  }
}

describe("plan lint: evidence types", () => {
  it("code maps clear checks to an evidence type and keeps explicit tags", () => {
    assert.equal(classify("demo: after pressing jump the player rises 150 px"), "demo");
    assert.equal(classify("Pressing jump twice within 0.3 s jumps higher"), "demo");
    assert.equal(classify("The title screen shows the game name in yellow"), "visible");
    assert.equal(classify("shot: the win banner"), "shot");
    assert.equal(classify("probe: the music player is playing"), "probe");
    assert.equal(classify("test: test_enemy_patrol passes"), "test");
    for (const bad of ["Music started", "Log says music started", "The game feels fun", "It feels satisfying", "No warnings in the console", "visible: the log says jump", "test: the tests pass"]) {
      assert.equal(classify(bad), "invisible", bad);
    }
    assert.equal(classify("The kit is ours"), "unknown");
  });

  it('"music started" style checks are rewritten (by code to a probe without a model, by Haiku with one)', async () => {
    const p = plan([task("P-01", "player", ["The title shows on screen"]), task("P-02", "audio", ["Log says music started"]), task("P-03", "world", ["Music started"])]);
    const coded = await lintPlan(p);
    const t3 = coded.plan.tasks.find((t) => t.id === "P-03")!;
    assert.deepEqual(t3.evidence, ["probe"]);
    assert.match(t3.acceptance[0], /music player node reports playing = true/);
    // "Log says ..." is about the log: code can't rewrite it, so with no model the task has nothing left.
    assert.deepEqual(coded.report.rejected.map((r) => r.taskId), ["P-02"]);

    const haiku = new Rewriter({ "Log says music started": "probe: the music player node is playing 2 s after the level starts" });
    const fixed = await lintPlan(p, haiku);
    assert.equal(fixed.report.rejected.length, 0);
    const t2 = fixed.plan.tasks.find((t) => t.id === "P-02")!;
    assert.deepEqual(t2.evidence, ["probe"]);
    assert.equal(t2.acceptance[0], "the music player node is playing 2 s after the level starts");
    assert.equal(haiku.calls.length, 1, "one model pass for the whole plan");
    assert.deepEqual(haiku.calls[0].map((i) => i.criterion).sort(), ["Log says music started", "Music started"]);
    assert.ok(fixed.report.issues.some((i) => i.action === "rewritten" && i.taskId === "P-02"));
  });

  it('a planner\'s invisible check ("feels fun") is rejected or rewritten; a visible one maps to evidence', async () => {
    const p = plan([
      task("P-01", "player", ["The game feels fun", "The coin counter shows 0 at the start"]),
      task("P-02", "world", ["Feels fun"]),
      task("P-03", "world", ["The level has a goal flag on screen"]),
      task("P-04", "world", ["A purple door is visible"], { dependsOn: ["P-02"] }),
    ]);
    const r = await lintPlan(p);
    const t1 = r.plan.tasks.find((t) => t.id === "P-01")!;
    assert.deepEqual(t1.acceptance, ["The coin counter shows 0 at the start"]);
    assert.deepEqual(t1.evidence, ["visible"]);
    assert.ok(r.report.issues.some((i) => i.criterion === "The game feels fun" && i.action === "rejected"));
    assert.deepEqual(r.report.rejected.map((x) => x.taskId), ["P-02"], "a task left with no check is rejected");
    // A rejected task's dependents keep a valid plan: P-04 now depends on what P-02 depended on.
    assert.deepEqual(r.plan.tasks.find((t) => t.id === "P-04")!.dependsOn, ["P-01"]);
    assert.deepEqual(validatePlan(r.plan), []);

    const model = await lintPlan(p, new Rewriter({ "Feels fun": "demo: after pressing jump the player lands on the next platform within 1 s" }));
    assert.deepEqual(model.plan.tasks.find((t) => t.id === "P-02")!.evidence, ["demo"]);
    // A rewrite that still names nothing visible is rejected, not trusted.
    const sly = await lintPlan(p, new Rewriter({ "Feels fun": "visible: it feels really fun" }));
    assert.deepEqual(sly.report.rejected.map((x) => x.taskId), ["P-02"]);
  });

  it("the visible check reaches the reviewer tagged with its evidence, and the harness call carries the mechanic flag", async () => {
    const p = plan([
      task("P-01", "player", ["The kit's title reads Jumpy on screen"], { mechanic: false }),
      task("P-02", "player", ["Pressing jump in the air jumps once more"], { mechanic: true }),
      task("P-03", "audio", ["music started"], { mechanic: false }),
    ]);
    const { plan: linted } = await lintPlan(p);
    const link = new TestLink(FRIENDS);
    link.must("proposeTasks", {
      lanes: linted.lanes.map((l) => ({ id: l.id, name: l.name })),
      tasks: linted.tasks.map((t) => ({ id: boardTaskId(1, t.id), laneId: t.laneId, title: t.title, acceptance: t.acceptance, agent: "worker" })),
    });
    link.must("approvePlan", { actorId: "m1" });
    const calls: HarnessCall[] = [];
    const adapter = new HarnessAdapter(link, {
      gameDir: "/g", outDir: mkdtempSync(join(tmpdir(), "bp-lint-")),
      runner: async (c) => {
        calls.push(c);
        return { status: "passed" };
      },
    });
    adapter.queue(linted);
    await adapter.runAll();
    assert.deepEqual(calls.map((c) => c.mechanic), [false, true, false], "party harness calls carry the mechanic flag");
    assert.deepEqual(calls.map((c) => c.acceptance), [
      ["visible: The kit's title reads Jumpy on screen"],
      ["demo: Pressing jump in the air jumps once more"],
      ["probe: the music player node reports playing = true at the moment the check describes"],
    ]);
    // The Board keeps the plain words for the players.
    assert.equal(link.state.tasks[1].acceptance[0], "Pressing jump in the air jumps once more");
  });

  it("call-outs and follow-ups without a plan's tags are tagged by code; unseeable ones go when another is left", () => {
    assert.deepEqual(harnessAcceptance(["The critter walks slower than before", "the console prints slow"]), ["demo: The critter walks slower than before"]);
    assert.deepEqual(harnessAcceptance(["The log shows it"]), ["The log shows it"], "never an empty list");
    assert.deepEqual(harnessAcceptance(["a", "b"], ["shot", "visible"]), ["shot: a", "visible: b"]);
  });
});

describe("plan lint: task size (RS-5)", () => {
  it(`a sprint keeps at most ${LIMITS.maxTasks} tasks; the rest wait for the next sprint`, async () => {
    const tasks = Array.from({ length: 11 }, (_, i) => task(`P-${String(i + 1).padStart(2, "0")}`, "world", ["The level shows a new platform"]));
    const r = await lintPlan(plan(tasks));
    assert.equal(r.plan.tasks.length, LIMITS.maxTasks);
    assert.deepEqual(r.report.deferred, ["P-09", "P-10", "P-11"]);
  });

  it(`a task planning more than ${LIMITS.maxFiles} files, or more than ${LIMITS.maxChecks} checks, is rejected`, async () => {
    const files = ["a.gd", "b.gd", "c.tscn", "d.tscn", "e.gd"];
    const r = await lintPlan(plan([
      task("P-01", "player", ["The title shows"]),
      task("P-02", "world", ["A red enemy is visible"], { files }),
      task("P-03", "world", Array.from({ length: 6 }, (_, i) => `The level shows platform ${i + 1}`)),
      task("P-04", "world", ["A blue door is visible"], { files: files.slice(0, 3) }),
    ]));
    assert.deepEqual(r.report.rejected.map((x) => x.taskId), ["P-02", "P-03"]);
    assert.ok(r.plan.tasks.some((t) => t.id === "P-04"));
  });

  it("model drafts outside 3 to 8 tasks are refused; mechanic and files carry through", () => {
    const input = { game: "games/x", soul: {} as never, style: {} as never, flowPlan: { ...plan([]), tasks: [] } as never, members: [{ id: "m1", name: "Mike", interest: "" }] };
    const lanes = plan([]).lanes;
    const t = (n: number) => ({ laneId: "world", title: `Task ${n}`, task: "Add one more platform to the level.", acceptance: ["demo: the player can land on it"], dependsOn: n > 1 ? [1] : [], mechanic: n % 2 === 0, files: ["scenes/level.tscn"] });
    const ok = fromDraft(input, { lanes, tasks: [1, 2, 3].map(t) }, 1)!;
    assert.deepEqual(ok.tasks.map((x) => x.mechanic), [false, true, false]);
    assert.deepEqual(ok.tasks[0].files, ["scenes/level.tscn"]);
    assert.equal(fromDraft(input, { lanes, tasks: Array.from({ length: 9 }, (_, i) => t(i + 1)) }, 1), null);
  });

  it("T-96: a model draft without the starter plan's core loop gets it back as task 2 (first playable after 3 tasks)", () => {
    const loop = { id: "P-02", title: "Core loop", task: "Make the core loop playable from start to finish: run, stomp, reach the flag.", acceptance: ["The input demo's screenshots show one round of the core loop"], dependsOn: ["P-01"], mechanic: true };
    const input = { game: "games/x", soul: {} as never, style: {} as never, flowPlan: { ...plan([]), tasks: [{ id: "P-01", title: "Make the kit yours", task: "kit", acceptance: ["The title shows"], dependsOn: [] }, loop] } as never, members: [{ id: "m1", name: "Mike", interest: "" }] };
    const lanes = plan([]).lanes;
    const t = (title: string, dependsOn: number[]) => ({ laneId: "world", title, task: `Add this to the level: ${title}.`, acceptance: ["demo: it works"], dependsOn, mechanic: true });
    // Run 2's live plan: kit, then mechanics, no core loop.
    const d = { lanes, tasks: [t("Make the kit Stomp & Sprint", []), t("Stompable critters", [1]), t("Spike pits", [1, 2]), t("Coins", [1])] };
    const got = fromDraft(input, d, 1)!;
    assert.deepEqual(got.tasks.map((x) => x.title), ["Make the kit Stomp & Sprint", "Core loop", "Stompable critters", "Spike pits", "Coins"]);
    assert.equal(got.tasks[1].task, loop.task);
    assert.equal(got.tasks[1].mechanic, true);
    assert.deepEqual(got.tasks[1].dependsOn, ["P-01"]);
    // Positions after the insert move up by one; dependencies follow them.
    assert.deepEqual(got.tasks[3].dependsOn, ["P-01", "P-03"]);
    assert.deepEqual(got.tasks[4].dependsOn, ["P-01"]);
    // A draft that already has a core loop in its first three tasks is left alone.
    const kept = fromDraft(input, { lanes, tasks: [t("Kit", []), t("Core loop: run and stomp", [1]), t("Spikes", [2])] }, 1)!;
    assert.deepEqual(kept.tasks.map((x) => x.title), ["Kit", "Core loop: run and stomp", "Spikes"]);
    // A draft already at the size limit loses its last task to make room.
    const full = fromDraft(input, { lanes, tasks: Array.from({ length: LIMITS.maxTasks }, (_, i) => t(`Task ${i + 1}`, i ? [1] : [])) }, 1)!;
    assert.equal(full.tasks.length, LIMITS.maxTasks);
    assert.equal(full.tasks[1].title, "Core loop");
    assert.equal(full.tasks.at(-1)!.title, `Task ${LIMITS.maxTasks - 1}`);
    // Review (T-96): a draft over the limit is still refused, not trimmed into a valid plan.
    assert.equal(fromDraft(input, { lanes, tasks: Array.from({ length: LIMITS.maxTasks + 1 }, (_, i) => t(`Task ${i + 1}`, i ? [1] : [])) }, 1), null);
    // A core loop as the model's task 1 counts: no second one.
    const first = fromDraft(input, { lanes, tasks: [t("Core loop: run and stomp", []), t("Spikes", [1]), t("Coins", [1])] }, 1)!;
    assert.deepEqual(first.tasks.map((x) => x.title), ["Core loop: run and stomp", "Spikes", "Coins"]);
  });

  it("the Producer prompt carries numeric size examples and the evidence types", () => {
    const text = PRODUCER_RULES.join("\n");
    assert.match(text, /3 to 8 tasks/);
    assert.match(text, /at most 4 files/);
    for (const k of ["demo:", "shot:", "probe:", "visible:", "test:"]) assert.ok(text.includes(k), k);
    assert.match(text, /not "music started"/);
  });

  it("the Producer lints a model plan, and falls back to the rules when the lint rejects a task", async () => {
    const draft = (acceptance: string[]): SplitDraft => ({
      lanes: plan([]).lanes,
      tasks: [
        { laneId: "player", title: "Kit", task: "Make the kit ours with a title.", acceptance: ["The title reads Jumpy on screen"], dependsOn: [], mechanic: false, files: ["scenes/title.tscn"] },
        { laneId: "player", title: "Jump", task: "Add a double jump to the player.", acceptance: ["demo: pressing jump twice rises higher than once"], dependsOn: [1], mechanic: true, files: ["scripts/player.gd"] },
        { laneId: "audio", title: "Music", task: "Loop a tune in the level.", acceptance, dependsOn: [1], mechanic: false, files: ["scenes/music.tscn"] },
      ],
    });
    const flowPlan = { ...plan([]), tasks: [
      { id: "P-01", title: "Make the kit yours", task: "Rename the kit to the game name.", acceptance: ["The title shows the game name"], dependsOn: [], mechanic: false },
      { id: "P-02", title: "Mechanic: jump", task: "Make the player jump higher.", acceptance: ["Pressing jump rises 200 px"], dependsOn: ["P-01"], mechanic: true },
      { id: "P-03", title: "Art pass", task: "Recolour the background.", acceptance: ["The background is purple"], dependsOn: ["P-01"], mechanic: false },
    ] };
    const input = { game: "games/x", soul: {} as never, style: {} as never, flowPlan: flowPlan as never, members: [{ id: "m1", name: "Mike", interest: "" }] };
    const model = (acc: string[], rewrite?: Record<string, string>): ProducerModel => ({
      split: async () => draft(acc),
      ...(rewrite ? { rewriteChecks: (items: RewriteItem[]) => new Rewriter(rewrite).rewriteChecks(items) } : {}),
    });
    const good = await new Producer(model(["probe: the music node is playing"])).plan(input);
    assert.equal(good.source, "model");
    assert.deepEqual(good.plan.tasks.map((t) => t.evidence), [["visible"], ["demo"], ["probe"]]);
    assert.deepEqual(good.plan.tasks.map((t) => t.mechanic), [false, true, false]);
    assert.deepEqual(validatePlan(good.plan), [], "evidence and files fit the party plan schema");

    const bad = await new Producer(model(["The vibe feels great"])).plan(input);
    assert.equal(bad.source, "rules", "an unfixable model plan falls back to the rule-based split");
    assert.ok(bad.plan.tasks.every((t) => t.evidence?.length === t.acceptance.length));

    const rescued = await new Producer(model(["The log says music started"], { "The log says music started": "probe: the music node is playing" })).plan(input);
    assert.equal(rescued.source, "model", "Haiku's rewrite keeps the model plan");
  });
});
