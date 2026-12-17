// Acceptance 1 to 3: the driver acts only through visible elements, flags
// silent waits and content-level breaks on its own, and runs several
// personas at once with an invite shared from the screen.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium, type Browser } from "playwright";
import { contentHits, loadContentWords, runScenario } from "../src/driver.ts";
import { heuristicFor } from "../src/cli.ts";
import { ScriptedModel } from "../src/model.ts";
import { startFixture, type Fixture } from "./fixtures/server.ts";
import { clickNamed, personas, scenario, tmp, typeInto } from "./helpers.ts";

let browser: Browser;
let fx: Fixture;
before(async () => {
  fx = await startFixture();
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  await fx.close();
});

const base = () => ({ target: fx.url, personas, mode: "dry" as const, browser, settleMs: 600 });

test("a scripted persona reaches the lobby using only on-screen controls; hidden ones never reach it", async () => {
  const model = new ScriptedModel([
    clickNamed("Start a party"),
    typeInto("Your name", "Jordan"),
    clickNamed("Open my lobby"),
    { thought: "made it", notes: [{ kind: "delight", text: "two taps!", auto: false }], action: { type: "done", outcome: "success" }, scores: { fun: 4, clarity: 5 } },
  ]);
  const out = tmp();
  const t = await runScenario(scenario(), { ...base(), outDir: out, model });
  assert.equal(t.actors[0].outcome, "success", JSON.stringify(t.steps.map((s) => s.did)));
  assert.deepEqual(t.actors[0].scores, { fun: 4, clarity: 5 });
  assert.match(t.steps.at(-1)!.url, /\/party\/p\d+/);
  for (const turn of model.seen) {
    for (const hidden of ["Secret admin", "Ghost button", "Aria hidden button", "Zero size", "Covered button"]) {
      assert.ok(!turn.elements.some((e) => e.name === hidden), `${hidden} shown at step ${turn.step}`);
    }
    assert.ok(!/tid-/.test(turn.elementsText + turn.aria));
  }
  assert.equal(t.actors[0].device, "phone");
  assert.ok(existsSync(join(out, t.steps[0].screenshot)), "a screenshot per step");
});

test("an action on a ref that is not on screen is refused and logged, and the model is told", async () => {
  const model = new ScriptedModel([
    { thought: "click something hidden", notes: [], action: { type: "click", ref: 99 } },
    (turn) => ({ thought: `told: ${turn.lastError}`, notes: [], action: { type: "done", outcome: "gave_up" } }),
  ]);
  const t = await runScenario(scenario(), { ...base(), outDir: tmp(), model });
  assert.equal(t.steps[0].ok, false);
  assert.match(t.steps[0].error ?? "", /not on screen/);
  assert.match(t.steps[1].thought, /told: ref 99 is not on screen/);
});

test("sharing a link that was never on screen is refused", async () => {
  const model = new ScriptedModel([
    { thought: "make up a link", notes: [], action: { type: "share", text: "join http://evil.example/join/x" } },
    { thought: "ok", notes: [], action: { type: "done", outcome: "gave_up" } },
  ]);
  const t = await runScenario(scenario(), { ...base(), outDir: tmp(), model });
  assert.equal(t.steps[0].ok, false);
  assert.match(t.steps[0].error ?? "", /never saw/);
  assert.equal(t.chat.length, 0);
});

test("a wait over the threshold with no visible change is flagged automatically", async () => {
  const s = scenario({ seed_targets: { slow_ms: 4000 } });
  const model = new ScriptedModel([
    clickNamed("Start a party"),
    typeInto("Your name", "Jordan"),
    clickNamed("Open my lobby"),
    { thought: "hm", notes: [], action: { type: "wait", seconds: 8 } },
    { thought: "there", notes: [], action: { type: "done", outcome: "success" } },
  ]);
  const t = await runScenario(s, { ...base(), outDir: tmp(), model, seeds: ["silent-wait"] });
  const waits = t.steps.flatMap((x) => x.notes).filter((n) => n.kind === "slow_wait");
  assert.equal(waits.length, 1, JSON.stringify(t.steps.map((x) => [x.did, x.notes])));
  assert.ok(waits[0].auto);
  assert.match(waits[0].text, /took [3-9] s to respond to "click button "Open my lobby""/i);
  assert.match(waits[0].text, /no visible change/);
});

test("no slow_wait without a slow request (the control)", async () => {
  const model = new ScriptedModel([clickNamed("Start a party"), typeInto("Your name", "J"), clickNamed("Open my lobby"), { thought: "ok", notes: [], action: { type: "done", outcome: "success" } }]);
  const t = await runScenario(scenario(), { ...base(), outDir: tmp(), model });
  assert.equal(t.steps.flatMap((x) => x.notes).filter((n) => n.kind === "slow_wait").length, 0);
});

test("content above the party's level is an automatic finding; the persona's own words are not", async () => {
  const words = loadContentWords("everyone");
  assert.deepEqual(contentHits("Buddy: slime instead of blood?", words, ["can it have blood"]), ["blood"]);
  assert.deepEqual(contentHits("You said: can it have blood", words, ["can it have blood"]), []);
  assert.deepEqual(contentHits("blood everywhere", loadContentWords("mature"), []), []);
  const s = scenario({ start_path: "/party/p1?name=Max&edgy=1", actors: [{ as: "max", persona: "kid-everyone", name: "Max" }] });
  const model = new ScriptedModel([{ thought: "lol", notes: [], action: { type: "done", outcome: "success" } }]);
  const t = await runScenario(s, { ...base(), outDir: tmp(), model });
  const v = t.steps[0].notes.find((n) => n.kind === "content_violation");
  assert.ok(v?.auto);
  assert.match(v!.text, /everyone.*blood/);
  assert.equal(t.actors[0].device, "tablet");
});

test("the content check reads the whole page, not just the part the model is shown", async () => {
  const s = scenario({ start_path: "/party/p1?name=Max&edgy=1&long=1", actors: [{ as: "max", persona: "kid-everyone", name: "Max" }] });
  const model = new ScriptedModel([{ thought: "lol", notes: [], action: { type: "done", outcome: "success" } }]);
  const t = await runScenario(s, { ...base(), outDir: tmp(), model });
  assert.ok(!model.seen[0].text.includes("blood"), "the model's view is cut in the middle");
  const v = t.steps[0].notes.find((n) => n.kind === "content_violation");
  assert.ok(v?.auto, JSON.stringify(t.steps[0].notes));
  assert.match(v!.text, /blood/);
});

test("push-to-talk: speak holds the on-screen mic and the page hears the words", async () => {
  const s = scenario({ start_path: "/party/p1?name=Max", actors: [{ as: "max", persona: "kid-everyone", name: "Max" }] });
  const model = new ScriptedModel([
    (t) => ({ thought: "talk", notes: [], action: { type: "speak", ref: t.elements.find((e) => e.name === "Hold to talk")!.ref, text: "giant poop monster" } }),
    { thought: "see", notes: [], action: { type: "done", outcome: "success" } },
  ]);
  const t = await runScenario(s, { ...base(), outDir: tmp(), model });
  assert.ok(t.steps[0].ok, t.steps[0].error);
  assert.ok(model.seen[1].text.includes("You said: giant poop monster"), model.seen[1].text);
});

test("host and friend run at once; the friend joins from the link the host shared from the screen", async () => {
  const s = scenario({
    id: "fixture-party",
    actors: [
      { as: "host", persona: "party-host", name: "Priya" },
      { as: "ben", persona: "party-friend", name: "Ben", start: "invite" },
    ],
  });
  const t = await runScenario(s, { ...base(), outDir: tmp(), model: (_a, p) => heuristicFor(p) });
  const host = t.actors.find((a) => a.as === "host")!;
  const ben = t.actors.find((a) => a.as === "ben")!;
  assert.equal(host.outcome, "success", JSON.stringify(t.steps.map((x) => [x.actor, x.did, x.error])));
  assert.equal(ben.outcome, "success", JSON.stringify(t.steps.map((x) => [x.actor, x.did, x.error])));
  assert.equal(t.chat.length, 1);
  assert.match(t.chat[0].text, /\/join\/tok\d+abcdef/);
  const benSteps = t.steps.filter((x) => x.actor === "ben");
  assert.equal(benSteps[0].action.type, "open_link");
  // Concurrent, not one after the other: the two runs overlap in time.
  assert.ok(ben.started_t < host.ended_t, `ben started at ${ben.started_t}, host ended at ${host.ended_t}`);
  assert.ok(host.started_t < ben.ended_t, `host started at ${host.started_t}, ben ended at ${ben.ended_t}`);
  assert.equal(ben.device, "phone");
});

test("open_link takes only the exact link from the chat, not a piece of it", async () => {
  const s = scenario({
    id: "fixture-party",
    actors: [
      { as: "host", persona: "party-host", name: "Priya" },
      { as: "ben", persona: "party-friend", name: "Ben", start: "invite" },
    ],
  });
  let tried = "";
  const ben = new ScriptedModel([
    (t) => {
      const link = /https?:\/\/\S+/.exec(t.chat.map((m) => m.text).join(" "))![0].replace(/[.,!?]+$/, "");
      tried = link.slice(0, link.lastIndexOf("/") + 1);
      return { thought: "shorter", notes: [], action: { type: "open_link", url: tried } };
    },
    { thought: "ok", notes: [], action: { type: "done", outcome: "gave_up" } },
  ]);
  const t = await runScenario(s, { ...base(), outDir: tmp(), model: (a, p) => (a.as === "ben" ? ben : heuristicFor(p)) });
  const first = t.steps.find((x) => x.actor === "ben")!;
  assert.equal(first.ok, false, JSON.stringify(first));
  assert.match(first.error ?? "", /nobody sent you/);
  assert.ok(tried.endsWith("/join/"), tried);
});
