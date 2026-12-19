// T-38: the Producer's rule split for a Roblox plan uses the Roblox lanes
// (gameplay, world, UI, data), and every check is a named spec check the
// plan lint keeps (no screenshot or demo checks: there is no headless Roblox).
import assert from "node:assert/strict";
import { test } from "node:test";
import { FlowSession } from "../../../flow/src/engine.ts";
import { Producer, ROBLOX_LANES, ruleSplit } from "../src/producer.ts";
import { REALIZE_STEPS, ROBLOX_REALIZE_STEP } from "../src/realize.ts";

async function robloxOutputs(kit = "obby") {
  const s = new FlowSession("games/sky-hop");
  s.state.party = true;
  for (let i = 0; i < 30 && !s.done; i++) {
    const q = (await s.question())!;
    await s.answer(q.step === "pitch" ? "An obby where friends race up floating islands" : q.step === "target" ? "roblox" : q.step === "robloxKit" ? kit : "ok");
  }
  return s.finish();
}

test("realize asks the Roblox kit question as a realize step", () => {
  assert.equal(ROBLOX_REALIZE_STEP, "robloxKit");
  assert.ok(!REALIZE_STEPS.includes("robloxKit"), "the Godot realize steps are unchanged");
});

test("a Roblox plan splits into gameplay, world, UI and data lanes", async () => {
  const out = await robloxOutputs();
  const { lanes, tasks } = ruleSplit(out.plan);
  assert.deepEqual(lanes.map((l) => l.id), ["gameplay", "world", "ui", "data"]);
  assert.deepEqual(ROBLOX_LANES.map((l) => l.id), ["gameplay", "world", "ui", "data"]);
  assert.equal(tasks[0].laneId, "gameplay", "the kit task is gameplay");
  assert.ok(tasks.some((t) => t.laneId === "data" && /Save/.test(t.title)));
});

test("the plan lint keeps every Roblox check as a named test, nothing rejected", async () => {
  const out = await robloxOutputs("arena");
  const p = new Producer();
  const { plan, source } = await p.plan({
    game: "games/sky-hop", soul: out.gameSoul, style: out.styleBible, flowPlan: out.plan,
    members: [{ id: "m1", name: "Ana", interest: "I like saving stats and leaderboards" }, { id: "m2", name: "Ben", interest: "I build obby courses" }],
  });
  assert.equal(source, "rules");
  assert.equal(plan.engine, "roblox");
  assert.equal(plan.kit.slug, "arena");
  assert.deepEqual(p.lastLint!.rejected, []);
  for (const t of plan.tasks) assert.ok(t.evidence!.every((e) => e === "test"), `${t.id}: ${t.evidence}`);
  assert.equal(plan.lanes.find((l) => l.id === "data")!.ownerId, "m1", "the stats fan gets the data lane");
  assert.equal(plan.lanes.find((l) => l.id === "world")!.ownerId, "m2", "the course builder gets the world lane");
});

test("a remix of a Roblox game keeps Roblox and its kit without a vote", async () => {
  const { TestLink, FRIENDS, newSession, allVote } = await import("./helpers.ts");
  const link = new TestLink(FRIENDS);
  const { s } = newSession(link, { keep: { engine: "roblox", kit: "tycoon" } });
  await s.start();
  await allVote(s, link, "ok");
  const steps = s.events.filter((e) => e.type === "answer").map((e) => (e.type === "answer" ? `${e.step}=${e.value}` : ""));
  assert.ok(steps.includes("target=roblox"), steps.join(" "));
  assert.ok(steps.includes("robloxKit=tycoon"), steps.join(" "));
  assert.equal(s.soul!.engine, "roblox");
  assert.equal(s.soul!.kit.slug, "tycoon");
  assert.ok(link.said.some((l) => /Kept from the original game: Roblox/.test(l.text)));
});
