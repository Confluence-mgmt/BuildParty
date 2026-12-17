// Live: real Opus (claude-opus-5-5). Three friends pitch in "everyone" mode:
// Opus clusters and merges, the group votes, T-06's brief model polishes
// GameSoul.md. Then an "inspire us" round with Opus pitches. Skips without
// ANTHROPIC_API_KEY. Run with `make director-live`. Budget: under $2 (the
// meter caps the whole run at $1.50; a run costs well under that).
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { findIp } from "../../../../flow/src/guard.ts";
import { linkValues } from "@buildparty/board";
import { ClaudeDirectorModel, SpendMeter } from "../../src/model.ts";
import { TestParty } from "../helpers.ts";

const skip = process.env.ANTHROPIC_API_KEY ? false : "ANTHROPIC_API_KEY not set";

describe("live director", { skip }, () => {
  it("merges real pitches, the group picks one, GameSoul is valid, under $2", { timeout: 900_000 }, async () => {
    const meter = new SpendMeter(1.5);
    const model = new ClaudeDirectorModel(meter);
    const p = new TestParty(undefined, { model, director: { log: (l) => process.stdout.write(`${l}\n`) } });
    await p.startIdeate();
    await p.pitch("m1", "Glow Garden", "A cozy game where you grow glowing mushrooms to light up a dark cave.");
    await p.pitch("m2", "Mushroom Raiders", "A PvP arena where rival gardeners raid each other's mushroom patches.");
    await p.pitch("m3", "Spore Hop", "A platformer where you jump between giant mushrooms to reach the top of the forest.");
    assert.equal(model.calls.merge, 1);
    const options = p.voteCards();
    assert.ok(options.length >= 2 && options.length <= 3, `2 or 3 merged cards, got ${options.length}`);
    for (const c of p.byDirector()) assert.equal(findIp(`${c.title} ${c.oneLine}`), null);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, options[0].id);
    const g = p.gameSoul();
    assert.deepEqual(g.errors, []);
    assert.equal(p.state.party.phase, "realize");

    const q = new TestParty(undefined, { model, mode: "inspire" });
    await q.startIdeate();
    const cozy = q.byDirector("idea").find((c) => linkValues(c, "vibe").includes("cozy"))!;
    for (const m of ["m1", "m2", "m3"]) await q.vote(m, cozy.id);
    assert.equal(model.calls.inspire, 1);
    for (const m of ["m1", "m2", "m3"]) await q.vote(m, q.voteCards()[0].id);
    assert.deepEqual(q.gameSoul().errors, []);

    const lines = [...p.byDirector(), ...q.byDirector("pitch")].map((c) => `[${c.kind}] ${c.title}: ${c.oneLine}`);
    process.stdout.write(`${lines.join("\n")}\n\n${g.md}\nspent $${meter.spentUsd.toFixed(4)} calls ${JSON.stringify(model.calls)}\n`);
    assert.ok(meter.spentUsd < 2, `spent $${meter.spentUsd}`);
  });
});
