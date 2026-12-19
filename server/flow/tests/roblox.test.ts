// T-38: Roblox in the realize target question. Picking Roblox asks for a
// Roblox kit, and the outputs say engine roblox with that kit; Godot answers
// see the same questions and outputs as before.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { FlowSession, TARGETS, type Question } from "../src/engine.ts";
import { kitFolder, ROBLOX_KITS, robloxKitFor } from "../src/kits.ts";
import { parseGameSoul } from "../src/outputs.ts";
import { validate } from "../src/schema.ts";

/** Answers every question with "ok", except the steps named in `picks`. Returns the questions seen. */
async function run(picks: Record<string, string>, opts: { party?: boolean; pitch?: string } = {}) {
  const s = new FlowSession("games/sky-hop");
  if (opts.party) s.state.party = true;
  const seen: Question[] = [];
  for (let i = 0; i < 30 && !s.done; i++) {
    const q = (await s.question())!;
    seen.push(q);
    const a = q.step === "pitch" ? (opts.pitch ?? "An obby where we jump across floating islands to reach the top") : (picks[q.step] ?? "ok");
    await s.answer(a);
  }
  assert.ok(s.done, "the flow finished");
  return { s, seen, out: await s.finish() };
}

describe("T-38 target question", () => {
  it("offers Roblox with its one-line explanation; web stays recommended", async () => {
    const { seen } = await run({});
    const q = seen.find((x) => x.step === "target")!;
    const roblox = q.options!.find((o) => o.id === "roblox");
    assert.ok(roblox, "a Roblox option");
    assert.match(roblox.label, /Roblox Studio/);
    assert.match(roblox.label, /published place/);
    assert.match(roblox.label, /no live shared world/i);
    assert.equal(q.recommended, "web");
    assert.ok(TARGETS.some((t) => t.id === "roblox" && t.platforms.join() === "roblox"));
  });

  it("a Godot flow is unchanged: no Roblox kit question, same totals, Godot outputs", async () => {
    const { seen, out } = await run({});
    assert.ok(!seen.some((q) => q.step === "robloxKit"), "no Roblox kit question");
    assert.equal(seen.at(-1)!.step, "target", "target is still the last question");
    assert.ok(seen.every((q) => q.total === seen[0].total), "one total for every question");
    assert.equal(seen.at(-1)!.number, seen.at(-1)!.total);
    assert.equal(out.gameSoul.engine, "godot");
    assert.equal(out.plan.engine, "godot");
    assert.deepEqual(out.gameSoul.platforms, ["web"]);
  });

  it("picking Roblox asks for a Roblox kit, recommended from the genre", async () => {
    const { seen } = await run({ target: "roblox" });
    const q = seen.at(-1)!;
    assert.equal(q.step, "robloxKit");
    assert.equal(q.phase, "realize");
    assert.equal(q.number, q.total, "the last question");
    assert.equal(q.total, seen[0].total + 1, "one more question than the Godot flow");
    assert.deepEqual(q.options!.map((o) => o.id).sort(), ROBLOX_KITS.map((k) => k.slug).sort());
    assert.equal(q.recommended, "obby", "a platformer pitch gets the obby");
    assert.equal(robloxKitFor("survivor").slug, "arena");
  });

  it("Roblox outputs: engine roblox, the Roblox kit, platform roblox, setup copies games/_roblox/<kit>", async () => {
    const { out } = await run({ target: "roblox", robloxKit: "obby" }, { party: true });
    const soul = parseGameSoul(out.files["GameSoul.md"]);
    assert.deepEqual(validate("gamesoul", soul), []);
    assert.deepEqual(validate("plan", out.plan), []);
    assert.equal(soul.engine, "roblox");
    assert.equal(out.plan.engine, "roblox");
    assert.equal(soul.kit.slug, "obby");
    assert.deepEqual(soul.platforms, ["roblox"]);
    assert.equal(soul.playerCount.max, 6, "Roblox kits are multiplayer servers");
    assert.equal(out.plan.kit.setup, "cp -r games/_roblox/obby/. games/sky-hop/");
    assert.equal(kitFolder(ROBLOX_KITS[0]), `games/_roblox/${ROBLOX_KITS[0].slug}`);
    // Roblox has no screenshots or input demos: every check is a code or spec check.
    for (const t of out.plan.tasks) {
      assert.ok(!t.mechanic, `${t.id} needs no input demo`);
      for (const a of t.acceptance) assert.match(a, /^test: "[A-Za-z0-9]+\.spec\.luau"/, `${t.id}: ${a}`);
    }
    assert.match(out.plan.tasks[0].task, /KIT\.md/);
  });

  it("a free-text Roblox answer picks Roblox; a kit by letter works", async () => {
    const { out } = await run({ target: "make it a roblox game", robloxKit: "c" });
    assert.equal(out.plan.engine, "roblox");
    assert.equal(out.gameSoul.kit.slug, [...ROBLOX_KITS].map((k) => k.slug)[2]);
  });
});
