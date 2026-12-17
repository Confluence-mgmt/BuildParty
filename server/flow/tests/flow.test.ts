// T-06 acceptance: scripted answer sets (normal, frozen, IP request, scope
// creep) run through the flow with mocked models and with no model at all.
// Each must produce schema-valid GameSoul.md, style-bible.md and plan.json.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { FlowSession, STEP_ORDER } from "../src/engine.ts";
import { FakeModel } from "../src/fake.ts";
import { parseGameSoul, parseStyleBible } from "../src/outputs.ts";
import { runScript, type AnswerScript } from "../src/script.ts";
import { validate } from "../src/schema.ts";

const SCRIPTS = ["normal", "frozen", "ip", "creep"] as const;
export function loadScript(name: string): AnswerScript {
  return JSON.parse(readFileSync(join(import.meta.dirname, "scripts", `${name}.json`), "utf8"));
}

function noLaterText(files: Record<string, string>): string {
  const soul = parseGameSoul(files["GameSoul.md"]);
  const { later: _later, ...rest } = soul;
  return JSON.stringify(rest) + JSON.stringify(parseStyleBible(files["style-bible.md"])) + files["plan.json"];
}

for (const mode of ["no model", "mocked models"] as const) {
  describe(`scripted paths (${mode})`, () => {
    for (const name of SCRIPTS) {
      it(`${name}: produces schema-valid GameSoul.md, style-bible.md and plan.json`, async () => {
        const script = loadScript(name);
        const model = mode === "mocked models" ? new FakeModel() : undefined;
        const run = await runScript(script, { model });
        const { files, session } = run;

        const soul = parseGameSoul(files["GameSoul.md"]);
        const style = parseStyleBible(files["style-bible.md"]);
        const plan = JSON.parse(files["plan.json"]);
        assert.deepEqual(validate("gamesoul", soul), [], "GameSoul.md");
        assert.deepEqual(validate("style-bible", style), [], "style-bible.md");
        assert.deepEqual(validate("plan", plan), [], "plan.json");
        // The markdown is the source of truth: what we parse back is what we wrote.
        assert.deepEqual(soul, run.outputs.gameSoul);
        assert.deepEqual(style, run.outputs.styleBible);

        const e = script.expect ?? {};
        const redirects = session.state.redirects.length;
        if (e.genre) assert.equal(session.state.answers.genre, e.genre);
        if (e.vibe) assert.equal(session.state.answers.vibe, e.vibe);
        if (e.kit) assert.equal(soul.kit.slug, e.kit);
        if (e.artStyle) assert.equal(session.state.answers.artStyle, e.artStyle);
        if (e.mechanics !== undefined) assert.equal(soul.mechanics.length, e.mechanics);
        if (e.redirects !== undefined) assert.equal(redirects, e.redirects);
        if (e.minRedirects !== undefined) assert.ok(redirects >= e.minRedirects, `redirects ${redirects}`);
        if (e.allDefaults) {
          for (const h of session.state.history) assert.ok(h.usedDefault, `${h.step} used the default`);
          assert.equal(session.state.history[0].step, "pitch");
          assert.equal(session.state.history[1].step, "vibe", "a frozen pitch offers the 4 reference vibes");
        }
        const text = noLaterText(files).toLowerCase();
        for (const f of e.forbidden ?? []) assert.ok(!text.includes(f), `output must not contain "${f}"`);
        for (const l of e.later ?? []) {
          assert.ok(soul.later.some((x) => x.toLowerCase().includes(l.toLowerCase())), `"${l}" parked in Later: ${soul.later}`);
        }
        assert.equal(plan.kit.slug, soul.kit.slug);
        assert.equal(plan.game, script.game);
      });
    }
  });
}

describe("guardrails", () => {
  it("IP request: redirected to an original take, not obeyed", async () => {
    const s = new FlowSession("games/x");
    await s.question();
    const r = await s.answer("Make Mario Kart but with Zelda characters");
    assert.ok(r.redirect, "pitch naming a commercial game is redirected");
    assert.equal(s.state.current, "pitch", "still on the pitch step");
    assert.match(r.redirect!, /original/i);
    const q = await s.question();
    assert.ok(q && !/mario|zelda/i.test(q.recommended), `recommended take is original: ${q?.recommended}`);
    const r2 = await s.answer("ok");
    assert.ok(r2.usedDefault);
    assert.ok(!/mario|zelda/i.test(String(s.state.answers.pitch)));
  });

  it("IP request: typing another named game is redirected again", async () => {
    const s = new FlowSession("games/x");
    await s.question();
    await s.answer("Minecraft");
    const r = await s.answer("ok then Fortnite");
    assert.ok(r.redirect);
    assert.equal(s.state.redirects.length, 2);
  });

  it("scope creep: more than 3 mechanics are capped and the rest parked", async () => {
    const s = new FlowSession("games/x");
    for (const a of ["A platformer about a frog", "platformer", ""]) {
      await s.question();
      await s.answer(a);
    }
    const q = await s.question();
    assert.equal(q?.step, "mechanics");
    const r = await s.answer("Tongue grapple; Puff up to float; Croak to stun; Lily pad surfing; Fly collecting");
    assert.equal((s.state.answers.mechanics as string[]).length, 3);
    assert.ok(r.cut && r.cut.length === 2, `cut: ${r.cut}`);
    assert.ok(s.state.later.includes("Lily pad surfing"));
  });

  it("scope creep: a bigger scope is cut to one sitting", async () => {
    const s = new FlowSession("games/x");
    for (const a of ["A platformer about a frog", "", "", "", ""]) {
      await s.question();
      await s.answer(a);
    }
    assert.equal((await s.question())?.step, "scope");
    const r = await s.answer("A full game with 40 hours of content");
    assert.equal(s.state.answers.scope, "one-sitting");
    assert.ok(r.cut?.length);
  });

  it("multiplayer is parked for M2, the brief stays 1 player", async () => {
    const run = await runScript(loadScript("creep"), {});
    assert.deepEqual(run.outputs.gameSoul.playerCount, { min: 1, max: 1 });
  });

  it("a model-written brief that names IP or adds mechanics is not trusted", async () => {
    const model = new FakeModel({
      brief: () => ({
        gameSoul: { pitch: "Basically Super Mario Bros with a robot", mechanics: ["a", "bb", "ccc", "dddd", "eeeee"], name: "Robo Run" },
        style: { references: ["Exactly like Hollow Knight"] },
      }),
    });
    const run = await runScript(loadScript("normal"), { model });
    const soul = run.outputs.gameSoul;
    assert.equal(soul.name, "Robo Run", "clean fields from the model are kept");
    assert.ok(!/mario/i.test(soul.pitch), "pitch naming IP falls back to the draft");
    assert.ok(soul.mechanics.length <= 3);
    assert.ok(!run.files["style-bible.md"].toLowerCase().includes("hollow knight"));
    assert.deepEqual(validate("gamesoul", soul), []);
  });
});

describe("odd answers (review fixes)", () => {
  async function reach(s: FlowSession, step: string) {
    for (let q = await s.question(); q && q.step !== step; q = await s.question()) {
      await s.answer(q.step === "pitch" ? "A platformer about a frog" : "");
    }
  }

  for (const step of ["coreLoop", "tone", "controls", "artStyle", "audioMood"]) {
    for (const input of ["hm", "no", "z"]) {
      it(`${step}: "${input}" never breaks the brief`, async () => {
        const s = new FlowSession("games/x");
        await reach(s, step);
        const r = await s.answer(input);
        if (r.retry) {
          assert.equal(s.state.current, step, "asked again");
          await s.answer("");
        }
        while (!s.done) await s.answer("");
        const out = await s.finish();
        assert.deepEqual(validate("gamesoul", out.gameSoul), []);
      });
    }
  }

  it("an out-of-range letter asks again instead of being stored", async () => {
    const s = new FlowSession("games/x");
    await reach(s, "tone");
    const r = await s.answer("e");
    assert.ok(r.retry);
    assert.match(r.note!, /a to d/);
    assert.equal(s.state.current, "tone");
    assert.equal(s.state.answers.tone, undefined);
  });

  it("a one-letter pitch asks again", async () => {
    const s = new FlowSession("games/x");
    await s.question();
    const r = await s.answer("a");
    assert.ok(r.retry);
    assert.equal(s.state.current, "pitch");
  });

  it("scope creep typed at the vibe step: 'ok' takes the trimmed pitch and parks the rest", async () => {
    const s = new FlowSession("games/x");
    await s.question();
    await s.answer("idk");
    assert.equal((await s.question())?.step, "vibe");
    const r = await s.answer("An open world MMO with crafting and a cozy village");
    assert.ok(r.redirect);
    const offered = (await s.question())!.recommended;
    await s.answer("ok");
    assert.equal(s.state.answers.pitch, offered);
    assert.ok(!/mmo|open world|crafting/i.test(String(s.state.answers.pitch)));
    assert.ok(s.state.later.includes("Crafting"), String(s.state.later));
  });

  for (const where of ["pitch", "vibe"]) {
    it(`a 300+ character creep pitch at the ${where} step still finishes with a valid brief`, async () => {
      const long = "An open world platformer about a lighthouse keeper " + "who climbs rocky cliffs at dusk and rescues lost gulls ".repeat(6);
      assert.ok(long.length > 300);
      const s = new FlowSession("games/x");
      await s.question();
      if (where === "vibe") await s.answer("idk");
      const r = await s.answer(long);
      assert.ok(r.redirect);
      await s.answer("ok");
      while (!s.done) await s.answer("");
      const out = await s.finish();
      assert.deepEqual(validate("gamesoul", out.gameSoul), []);
      assert.ok(out.gameSoul.later.includes("Open world"));
    });
  }

  for (const pitch of ["A platformer to play with friends", "A cozy farm you play with friends and family"]) {
    it(`"${pitch}" is redirected and the multiplayer part parked`, async () => {
      const s = new FlowSession("games/x");
      await s.question();
      const r = await s.answer(pitch);
      assert.ok(r.redirect, "redirected");
      assert.doesNotMatch(r.redirect!, /park for later: \./);
      await s.answer("ok");
      assert.ok(!/friends/i.test(String(s.state.answers.pitch)), String(s.state.answers.pitch));
      assert.ok(s.state.later.some((l) => l.startsWith("Multiplayer")), String(s.state.later));
    });
  }

  for (const pitch of ["A Star online Wars space shooter", "A Harry co-op Potter wizard school platformer", "A Poke multiplayer mon collecting adventure"]) {
    it(`trimming scope creep never assembles an IP name: "${pitch}"`, async () => {
      const s = new FlowSession("games/x");
      await s.question();
      await s.answer(pitch);
      await s.answer("ok");
      while (!s.done) await s.answer("");
      const out = await s.finish();
      const { findIp } = await import("../src/guard.ts");
      assert.equal(findIp(out.files["GameSoul.md"]), null, out.gameSoul.pitch);
      assert.equal(findIp(out.files["plan.json"]), null);
    });
  }

  it("scrubIp replaces any field that still names IP", async () => {
    const { scrubIp } = await import("../src/outputs.ts");
    const run = await runScript(loadScript("normal"), {});
    const dirty = { ...run.outputs.gameSoul, pitch: "A Zelda game", mechanics: ["Throw a Poke Ball"], tone: "Like Minecraft" };
    const clean = scrubIp(dirty, run.session.state);
    const { findIp } = await import("../src/guard.ts");
    assert.equal(findIp(JSON.stringify(clean)), null);
    assert.deepEqual(validate("gamesoul", clean), []);
  });

  it("scope creep typed as the core loop or controls is parked, not written into the brief", async () => {
    const s = new FlowSession("games/x");
    await reach(s, "coreLoop");
    const r1 = await s.answer("Explore an open world MMO with crafting and online pvp trading");
    assert.ok(r1.cut?.length);
    await reach(s, "controls");
    const r2 = await s.answer("Online co-op split-screen controls with 4 players");
    assert.ok(r2.cut?.length);
    while (!s.done) await s.answer("");
    const out = await s.finish();
    const text = (out.files["GameSoul.md"].replace(/## Later[\s\S]*/, "") + out.files["plan.json"]).toLowerCase();
    for (const f of ["mmo", "open world", "crafting", "split-screen", "pvp"]) assert.ok(!text.includes(f), f);
    assert.ok(out.gameSoul.later.length >= 3);
  });
});

describe("defaults", () => {
  it("'I don't know' at any step gets that step's recommended default", async () => {
    const normal = loadScript("normal").answers;
    for (const step of STEP_ORDER.filter((s) => s !== "vibe")) {
      const s = new FlowSession("games/x");
      let i = 0;
      for (;;) {
        const q = await s.question();
        if (!q) break;
        if (q.step === step) {
          const shown = q.recommended;
          const r = await s.answer("I don't know");
          assert.ok(r.usedDefault, `${step}: used default`);
          if (step === "pitch") {
            assert.equal(s.state.current, "vibe", "frozen pitch goes to the vibes");
          } else {
            const v = s.state.answers[step];
            assert.equal(Array.isArray(v) ? v.join("; ") : v, shown, `${step}: stored the shown default`);
          }
          i++;
          continue;
        }
        await s.answer(q.step === "vibe" ? "" : normal[i++] ?? "");
      }
      assert.ok(s.done);
    }
  });

  it("every question has a recommended default and a one-line why", async () => {
    const s = new FlowSession("games/x");
    for (let q = await s.question(); q; q = await s.question()) {
      assert.ok(q.recommended.length > 0, `${q.step} recommended`);
      assert.ok(q.why.length > 0 && !q.why.includes("\n"), `${q.step} why`);
      assert.ok(["ideate", "realize"].includes(q.phase));
      await s.answer("");
    }
  });

  it("state survives a JSON round trip (the web API stores it)", async () => {
    const s = new FlowSession("games/x");
    await s.question();
    await s.answer("A puzzle game about sliding ice blocks");
    const s2 = new FlowSession("games/x", undefined, JSON.parse(JSON.stringify(s.state)));
    const q = await s2.question();
    assert.equal(q?.step, "genre");
    assert.equal(q?.recommended, "puzzle");
  });
});

describe("models", () => {
  it("mocked Sonnet phrases questions and Opus writes the brief", async () => {
    const model = new FakeModel();
    await runScript(loadScript("normal"), { model });
    assert.ok(model.questionCalls.length >= 10);
    assert.equal(model.briefCalls.length, 1);
  });
});

describe("party flow (T-15)", () => {
  async function pitch(party: boolean) {
    const s = new FlowSession("games/party-test");
    if (party) s.state.party = true;
    await s.question();
    return { s, r: await s.answer("An online co-op cave diving game where we hold the rope for each other") };
  }
  it("a co-op pitch is kept inside a party", async () => {
    const { s, r } = await pitch(true);
    assert.equal(r.redirect, undefined);
    assert.match(String(s.state.answers.pitch), /co-op/);
  });
  it("the same pitch is redirected and parked in a solo flow", async () => {
    const { r } = await pitch(false);
    assert.ok(r.redirect, "solo flow redirects multiplayer scope");
  });
  async function toPlayers(firstAnswer: string) {
    const s = new FlowSession("games/party-test");
    s.state.party = true;
    await s.question();
    await s.answer(firstAnswer);
    while (s.state.current !== "players") {
      await s.question();
      await s.answer("ok");
    }
    return { s, q: await s.question() };
  }
  it("inside a party with a shared-world kit, the flow recommends and keeps online play (T-19)", async () => {
    const { s, q } = await toPlayers("A platformer about a frog");
    assert.equal(s.state.answers.kit, "mp-platformer");
    assert.equal(q?.recommended, "online");
    const r = await s.answer("c");
    assert.equal(s.state.answers.players, "online");
    assert.equal(r.cut, undefined);
    while (!s.done) await s.answer("");
    const out = await s.finish();
    assert.deepEqual(out.gameSoul.playerCount, { min: 1, max: 6 });
    assert.deepEqual(validate("gamesoul", out.gameSoul), []);
    assert.equal(out.plan.kit.policy, "multiplayer");
    assert.match(out.plan.kit.setup, /games\/_kits\/platformer\/\. /);
  });
  it("the schema allows more than 1 player only on a shared-world kit", async () => {
    const run = await runScript(loadScript("normal"), {});
    const soul = run.outputs.gameSoul;
    assert.notEqual(soul.kit.slug.slice(0, 3), "mp-");
    assert.notDeepEqual(validate("gamesoul", { ...soul, playerCount: { min: 1, max: 6 } }), []);
    assert.deepEqual(validate("gamesoul", { ...soul, kit: { slug: "mp-platformer", label: "Shared platformer" }, playerCount: { min: 1, max: 6 } }), []);
    assert.notDeepEqual(validate("gamesoul", { ...soul, kit: { slug: "mp-platformer", label: "Shared platformer" }, playerCount: { min: 1, max: 7 } }), []);
  });
  it("inside a party, local play on one screen still keeps a solo first build", async () => {
    const { s } = await toPlayers("A platformer about a frog");
    const r = await s.answer("b");
    assert.equal(s.state.answers.players, "solo");
    assert.deepEqual(r.cut, ["Local multiplayer on one screen (the live world, M3)"]);
  });
  it("inside a party, a genre with no shared-world kit keeps a solo first build and parks online play for M3", async () => {
    const { s, q } = await toPlayers("A sokoban puzzle about crates");
    assert.notEqual(q?.recommended, "online");
    const r = await s.answer("c");
    assert.equal(s.state.answers.players, "solo");
    assert.deepEqual(r.cut, ["Online play with friends (the live world, M3)"]);
  });
});
