// Guardrails and building blocks: IP guard, 3-mechanic cap, scope check
// against the kit list, slugs, plan validation, spend metering.
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Card } from "@buildparty/protocol";
import { findCreep, findIp } from "../../../flow/src/guard.ts";
import { KITS } from "../../../flow/src/kits.ts";
import type { ParseClient } from "../../../flow/src/model.ts";
import { inspirePitches, mergeHeuristic, notesFor, validatePitches, validatePlan, VIBE_CHIPS } from "../src/merge.ts";
import { ClaudeDirectorModel, costOf, SpendCapError, SpendMeter } from "../src/model.ts";
import { slugFor, writeGameSoul } from "../src/soul.ts";
import { TestParty } from "./helpers.ts";

const card = (id: string, title: string, oneLine: string, kind: Card["kind"] = "pitch", authorId = "m1"): Card => ({ id, authorId, kind, title, oneLine, refs: [], votes: {} });
const root = () => mkdtempSync(join(tmpdir(), "bp-soul-"));

describe("GameSoul guardrails", () => {
  it("IP guard: a named game becomes an original take", async () => {
    const out = await writeGameSoul({ winner: card("c1", "Pokemon Party", "A Pokemon game where you catch Pikachu with friends."), addOns: [], gamesRoot: root() });
    assert.equal(findIp(out.outputs.files["GameSoul.md"]), null);
    assert.equal(out.slug, "party-game");
    assert.match(out.outputs.gameSoul.pitch, /creature/i);
  });

  it("at most 3 mechanics; extra add-ons are parked in Later", async () => {
    const ideas = ["Swing on vines", "Double jump off walls", "Glide with a leaf", "Ride a beetle"].map((t, i) => card(`i${i}`, t, t, "idea", "m2"));
    const out = await writeGameSoul({ winner: card("c1", "Jungle Hop", "A platformer through a jungle canopy."), addOns: ideas, gamesRoot: root() });
    assert.equal(out.outputs.gameSoul.mechanics.length, 3);
    assert.deepEqual(out.outputs.gameSoul.mechanics, ["Swing on vines", "Double jump off walls", "Glide with a leaf"]);
    assert.ok(out.outputs.gameSoul.later.includes("Ride a beetle"));
  });

  it("a party platformer gets the shared-world kit and plays online from the first build (T-19)", async () => {
    const out = await writeGameSoul({
      winner: card("c1", "Frog Hop", "A platformer where we jump across lily pads together, online with friends"),
      addOns: [],
      gamesRoot: root(),
    });
    const s = out.outputs.gameSoul;
    assert.equal(s.kit.slug, "mp-platformer");
    assert.equal(out.state.answers.players, "online");
    assert.deepEqual(s.playerCount, { min: 1, max: 6 });
    assert.ok(!s.later.some((l) => /together online/i.test(l)), s.later.join(" | "));
    assert.equal(out.outputs.plan.kit.policy, "multiplayer");
    assert.match(out.outputs.plan.kit.setup, /games\/_kits\/platformer\//);
  });

  it("scope check: creep is cut to Later and the kit is on the kit list", async () => {
    const out = await writeGameSoul({
      winner: card("c1", "Sky Empire", "An open world MMO racing game with 100 levels, online with friends"),
      addOns: [card("i1", "Crafting", "A crafting system for car parts", "idea", "m2")],
      gamesRoot: root(),
    });
    const s = out.outputs.gameSoul;
    assert.ok(KITS.some((k) => k.slug === s.kit.slug));
    assert.equal(s.kit.slug, "3d-racing-game");
    // Inside a party, online play is not creep (T-15): the pitch may keep it, everything else is cut.
    assert.deepEqual(findCreep(s.pitch, { party: true }), [], s.pitch);
    assert.ok(s.later.includes("100 levels"));
    assert.ok(s.later.includes("Open world"));
    assert.ok(s.later.includes("Play it together online (the live world, M3)"), s.later.join(" | "));
    assert.ok(s.later.some((l) => /crafting/i.test(l)), "a creep add-on is parked, not a mechanic");
  });

  it("party scope (T-15): a co-op pitch keeps its co-op; on a shared-world kit it plays online (T-19)", async () => {
    const out = await writeGameSoul({ winner: card("c1", "Rope Pals", "A co-op cave diving game where we hold the rope for each other"), addOns: [], gamesRoot: root() });
    const s = out.outputs.gameSoul;
    assert.match(s.pitch, /co-op/i, s.pitch);
    assert.equal(s.kit.slug, "mp-platformer");
    assert.equal(out.state.answers.players, "online");
    assert.ok(!s.later.includes("Play it together online (the live world, M3)"), s.later.join(" | "));
  });

  it("party scope (T-15): a co-op pitch on a solo-only kit keeps its co-op, online play is noted for M3", async () => {
    const out = await writeGameSoul({ winner: card("c1", "Crate Pals", "A co-op sokoban puzzle where we push crates for each other"), addOns: [], gamesRoot: root() });
    const s = out.outputs.gameSoul;
    assert.match(s.pitch, /co-op/i, s.pitch);
    assert.notEqual(s.kit.slug.slice(0, 3), "mp-");
    assert.equal(out.state.answers.players, "solo");
    assert.ok(s.later.includes("Play it together online (the live world, M3)"), s.later.join(" | "));
  });

  it("Director cards (vibes, fixes, notes) are never mechanics", async () => {
    const fix = card("f1", "Answer Bo's worry", "Keep the base, but fix this: too dark", "idea", "director");
    const out = await writeGameSoul({ winner: card("c1", "Glow Garden", "A cozy game where you grow glowing mushrooms."), addOns: [fix], gamesRoot: root() });
    assert.ok(!out.outputs.gameSoul.mechanics.some((m) => m.includes("too dark")));
  });

  it("slugs are folder-safe and unique", () => {
    const r = root();
    assert.equal(slugFor("Glow Garden!", r), "glow-garden");
    mkdirSync(join(r, "glow-garden"));
    assert.equal(slugFor("Glow Garden", r), "glow-garden-2");
    assert.match(slugFor("A".repeat(90), r), /^[a-z0-9][a-z0-9-]{0,40}$/);
    assert.equal(slugFor("!!!", r), "party-game");
  });

  it("a failed brief gives back the game folder it reserved (T-32a)", async () => {
    const gamesRoot = root();
    // A rewrite that blows up when the flow reads it: buildOutputs throws.
    const bad = {
      get gameSoul(): never {
        throw new Error("broken rewrite");
      },
    };
    const briefModel = { refineQuestion: async () => null, writeBrief: async () => bad as never };
    await assert.rejects(writeGameSoul({ winner: card("c1", "Jungle Hop", "A platformer through a jungle canopy."), addOns: [], gamesRoot, briefModel }));
    assert.deepEqual(readdirSync(gamesRoot), []);
    const ok = await writeGameSoul({ winner: card("c1", "Jungle Hop", "A platformer through a jungle canopy."), addOns: [], gamesRoot });
    assert.equal(ok.slug, "jungle-hop");
    assert.ok(existsSync(ok.gameDir) && ok.files.length > 0);
  });
});

describe("merging", () => {
  const P = [
    { id: "c1", author: "A", title: "Glow Garden", oneLine: "A cozy mushroom garden." },
    { id: "c2", author: "B", title: "Raiders", oneLine: "PvP raids on rival gardens." },
  ];

  it("names a conflict in one line, in the brief's form", () => {
    assert.deepEqual(notesFor(P).map((n) => n.text), ["A wants cozy, B wants PvP: cozy base with PvP moments?"]);
  });

  it("names an overlap when two pitches share a genre", () => {
    const n = notesFor([
      { id: "c1", author: "A", title: "Hop", oneLine: "A platformer about frogs." },
      { id: "c2", author: "B", title: "Leap", oneLine: "A platformer about cats." },
    ]);
    assert.equal(n[0].kind, "overlap");
    assert.match(n[0].text, /A and B both want a platformer/);
  });

  it("heuristic: 2 or 3 merged cards, each with every pitch as a parent", () => {
    assert.equal(mergeHeuristic(P).merged.length, 2);
    const three = mergeHeuristic([...P, { id: "c3", author: "C", title: "Hop", oneLine: "A platformer." }]);
    assert.equal(three.merged.length, 3);
    for (const m of three.merged) assert.deepEqual([...m.parentIds].sort(), ["c1", "c2", "c3"]);
    const four = mergeHeuristic([...P, { id: "c3", author: "C", title: "Hop", oneLine: "x" }, { id: "c4", author: "D", title: "Run", oneLine: "y" }]);
    assert.equal(four.merged.length, 3, "never more than 3");
  });

  it("validatePlan drops IP, unknown parents and single-parent merges", () => {
    assert.equal(validatePlan({ merged: [{ title: "X", oneLine: "x", parentIds: ["c1", "c9"] }, { title: "Y", oneLine: "y", parentIds: ["c1", "c2"] }] }, ["c1", "c2"]), null);
    const ok = validatePlan(
      {
        notes: [{ kind: "conflict", text: "Mario vs Zelda", cardIds: ["c1"] }, { kind: "overlap", text: "Both like mushrooms", cardIds: ["c1", "c2"] }],
        merged: [{ title: "A", oneLine: "a", parentIds: ["c1", "c2"] }, { title: "B", oneLine: "b", parentIds: ["c2", "c1"] }, { title: "C", oneLine: "c", parentIds: ["c1", "c2"] }, { title: "D", oneLine: "d", parentIds: ["c1", "c2"] }],
      },
      ["c1", "c2"],
    );
    assert.equal(ok!.merged.length, 3);
    assert.deepEqual(ok!.notes.map((n) => n.text), ["Both like mushrooms"]);
  });

  it("inspire: 4 vibe chips from T-06, 3 pitches per vibe, model pitches checked", () => {
    assert.equal(VIBE_CHIPS.length, 4);
    for (const v of VIBE_CHIPS) assert.equal(inspirePitches(v.id).length, 3);
    assert.equal(validatePitches([{ title: "A", oneLine: "Too short" }]), null);
    assert.equal(validatePitches([{ title: "Zelda", oneLine: "A Zelda game here" }, { title: "B", oneLine: "bbbbbbbbbb" }, { title: "C", oneLine: "cccccccccc" }]), null);
  });
});

describe("Opus model", () => {
  /** A parse client that returns canned outputs and usage. */
  function fakeClient(outputs: unknown[], usage = { input_tokens: 10_000, output_tokens: 2_000 }) {
    const calls: any[] = [];
    const client = {
      parse: async (params: any) => {
        calls.push(params);
        return { stop_reason: "end_turn", parsed_output: outputs.shift() ?? null, usage };
      },
    } as unknown as ParseClient;
    return { client, calls };
  }

  it("uses claude-opus-5-5 with AGENT.md and the borrowed skills, and meters spend", async () => {
    const { client, calls } = fakeClient([{ notes: [], merged: [] }]);
    const meter = new SpendMeter(1);
    const m = new ClaudeDirectorModel(meter, client);
    await m.merge({ pitches: [] });
    assert.equal(calls[0].model, "claude-opus-5-5");
    const sys = calls[0].system[0].text as string;
    assert.match(sys, /# Director/);
    assert.match(sys, /borrowed_skill name="brainstorming"/);
    assert.match(sys, /borrowed_skill name="brainstorm-game"/);
    assert.ok(Math.abs(meter.spentUsd - costOf({ input_tokens: 10_000, output_tokens: 2_000 })) < 1e-9);
    assert.ok(Math.abs(meter.spentUsd - 0.08) < 1e-9, "10k in + 2k out on Opus 5.5 is $0.08");
  });

  it("past the cap, calls are refused and the Director falls back to its own merge", async () => {
    const { client, calls } = fakeClient([]);
    const meter = new SpendMeter(0.01, 0.02);
    const m = new ClaudeDirectorModel(meter, client);
    await assert.rejects(m.merge({ pitches: [] }), SpendCapError);
    assert.equal(calls.length, 0);
    const p = new TestParty(undefined, { model: m });
    await p.startIdeate();
    await p.pitch("m1", "Glow Garden", "A cozy mushroom garden.");
    await p.pitch("m2", "Raiders", "PvP raids on rival gardens.");
    await p.pitch("m3", "Hop", "A platformer on mushrooms.");
    assert.equal(p.voteCards().length, 3, "built-in merge still runs");
  });
});
