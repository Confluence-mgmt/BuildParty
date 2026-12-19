// T-32c: the four budget accounting gaps the T-32b spot-check found.
//  1. every model client puts its spend on the meter (walks every client file);
//  2. spend outside a cost scope is never dropped (party "unscoped" or global bucket);
//  3. admission control: estimate + spent (+ running estimates) <= budget;
//  4. runParked() re-estimates and asks again when the estimate moved > 20%
//     (the realize scenario lives in server/agents/producer/tests/parked-estimate.test.ts).
// Models are fakes; $0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { admitted, budgets, GLOBAL_PARTY, isMetered, meterClient, meteredRunner, partyScoped, PartyBudget, MemoryCostStore, RESERVATION_TTL_MS, recordSpend, setUnscopedWarning, withCost, type BoardLike } from "../src/index.ts";

const REPO = resolve(import.meta.dirname, "../../..");

function board(budgetUsd = 10): BoardLike {
  return {
    party: { hostId: "m-host", budgetUsd },
    members: [
      { id: "m-host", name: "Ana" },
      { id: "m-ben", name: "Ben" },
    ],
    lanes: [{ id: "lane-combat", name: "Combat", ownerId: "m-ben" }],
  };
}

function meter(budgetUsd = 10) {
  const said: { to: string; text: string }[] = [];
  const b = new PartyBudget("p1", new MemoryCostStore());
  b.hooks = { board: () => board(budgetUsd), say: (to, text) => said.push({ to, text }) };
  return { b, said };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

/** A fake SDK messages client: every call used 1M input tokens (Sonnet $2, Opus $4, Haiku $0.10). */
function fakeClient() {
  const calls: string[] = [];
  const res = (model: string) => ({ stop_reason: "end_turn", parsed_output: null, content: [], usage: { input_tokens: 1_000_000, output_tokens: 0 }, model });
  return {
    calls,
    parse: async (body: { model: string }) => (calls.push(body.model), res(body.model)),
    create: async (body: { model: string }) => (calls.push(body.model), res(body.model)),
  };
}

// ------------------------------------------------------------------ gap 1

/**
 * Every file that talks to a model (imports an Anthropic SDK) and how its
 * spend reaches the meter. A new model client fails this test until it is
 * listed here, with a metering path the checks below can see.
 */
const CLIENTS: Record<string, "spend-meter" | "meter-client" | "harness-result" | "client-factory" | "record-spend" | "tool-server"> = {
  // Own SpendMeter: meter.add(...) after each call; SpendMeter.add calls recordSpend.
  "server/agents/buddy/src/model.ts": "spend-meter",
  "server/agents/buddy/src/consent.ts": "spend-meter",
  "server/agents/director/src/model.ts": "spend-meter",
  "server/agents/director/src/conflict.ts": "spend-meter",
  "server/agents/producer/src/art-director.ts": "spend-meter",
  "server/agents/producer/src/producer.ts": "spend-meter",
  "server/agents/callout/src/model.ts": "spend-meter",
  "server/agents/feedback/src/sprint.ts": "spend-meter",
  // Only builds a client (claudeClient) and defines the Producer's SpendMeter.
  "server/agents/producer/src/model.ts": "client-factory",
  // T-06's question flow: meterClient around its own client (T-32c gap 1).
  "server/flow/src/model.ts": "meter-client",
  // Publish safety check: recordSpend after each call (T-32c).
  "server/safety/src/classifier.ts": "record-spend",
  // Harness lead, workers, judge and the gates' reviewer: usage goes into the
  // harness result's cost, which meteredRunner records once per task.
  "server/harness/src/claude.ts": "harness-result",
  "server/gates/src/reviewer.ts": "harness-result",
  // T-37 non-visual evidence reviewer (Roblox): its usage.costUsd joins the gate report like reviewer.ts.
  "server/gates/src/nonvisual.ts": "harness-result",
  // T-54c code-first reviewer: its usage.costUsd joins the gate report like reviewer.ts.
  "server/gates/src/verdict.ts": "harness-result",
  // T-95 contract writer: its usage.costUsd goes back to the caller (the eval's spend row; the party's plan step when wired).
  "server/harness/src/contractwriter.ts": "harness-result",
  // T-54b: the worker's self-check tools (an in-process MCP server). It calls no
  // model; the tools run inside the worker's query, whose usage is claude.ts's.
  "server/harness/src/workertools.ts": "tool-server",
  // T-53: the role profiles' asset tools (an in-process MCP server). Keyword
  // search only (model: null), so it calls no model itself.
  "server/harness/src/roles.ts": "tool-server",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "vendor" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "tests" || name === "test" || name === "mock") continue;
      walk(p, out);
    } else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.(test|spec)\./.test(name) && !/^fake/.test(name)) out.push(p);
  }
  return out;
}

const callSites = (src: string) => [...src.matchAll(/\b(?:client|inner)\.(?:parse|create)\(|\bthis\.q\(/g)].map((m) => m.index!);

test("gap 1: every model client in the repo is listed, and each one's calls reach the budget recorder", () => {
  const found = ["server", "app", "packages"]
    .flatMap((d) => walk(join(REPO, d)))
    .filter((f) => /from\s+["']@anthropic-ai\/(sdk|claude-agent-sdk)(\/[^"']*)?["']/.test(readFileSync(f, "utf8")))
    .map((f) => relative(REPO, f));
  const unlisted = found.filter((f) => !(f in CLIENTS));
  assert.deepEqual(unlisted, [], `model clients with no metering path listed in CLIENTS: ${unlisted.join(", ")}`);
  for (const [file, how] of Object.entries(CLIENTS)) {
    assert.ok(found.includes(file), `${file} is listed but no longer imports the SDK: update CLIENTS`);
    const src = readFileSync(join(REPO, file), "utf8");
    const sites = callSites(src);
    if (how === "spend-meter" || how === "record-spend") {
      const hook = how === "spend-meter" ? /meter\.add\(|meteredClient\(/ : /recordSpend\(/;
      assert.ok(sites.length > 0, `${file}: no model call found`);
      for (const at of sites) {
        // The recorder runs right after the call returns (same function, a few lines on), or the client is a metered wrapper.
        const next = src.slice(at + 1).search(/\n  (?:async |private |public |get |[a-zA-Z_]+\()/);
        const after = src.slice(at, next < 0 ? undefined : at + 1 + next);
        const wrapped = /meteredClient\(/.test(src) && /this\.client = meteredClient\(/.test(src);
        assert.ok(hook.test(after) || wrapped, `${file}: a model call at offset ${at} has no ${how === "spend-meter" ? "meter.add" : "recordSpend"} after it`);
      }
    } else if (how === "meter-client") {
      assert.match(src, /meterClient\(/, `${file}: expected meterClient(...) around its SDK client`);
    } else if (how === "harness-result") {
      assert.match(src, /costUsd/, `${file}: expected its usage to go into the harness result's costUsd`);
    } else if (how === "client-factory") {
      assert.equal(sites.length, 0, `${file}: a client factory must not call the model itself`);
    } else if (how === "tool-server") {
      assert.equal(sites.length, 0, `${file}: a tool server must not call the model itself`);
      assert.doesNotMatch(src, /\bquery\(|new Anthropic\(/, `${file}: a tool server must not start a model query`);
    }
  }
  // Every SpendMeter class records on the party meter.
  for (const f of ["server/agents/buddy/src/model.ts", "server/agents/director/src/model.ts", "server/agents/producer/src/model.ts"]) {
    const src = readFileSync(join(REPO, f), "utf8");
    const add = src.slice(src.indexOf("class SpendMeter"), src.indexOf("class SpendMeter") + 800);
    assert.match(add, /recordSpend\(/, `${f}: SpendMeter.add must call recordSpend`);
  }
});

test("gap 1: SpendMeters, the question flow and the safety check put real calls on the party's meter, once each", async () => {
  budgets.reset();
  const { ClaudeModel } = await import("../../flow/src/model.ts");
  const { ClaudeDirectorModel, SpendMeter: DirectorMeter } = await import("../../agents/director/src/model.ts");
  const { ClaudeBuddyModel, SpendMeter: BuddyMeter } = await import("../../agents/buddy/src/model.ts");
  const { ClaudeSafetyClassifier } = await import("../../safety/src/classifier.ts");
  const draft = { gameSoul: { name: "x", pitch: "x", coreLoop: "x", mechanics: [], tone: "x", winCondition: "x", notThis: "x" }, styleBible: { palette: [], shapes: [], references: [], do: [], dont: [] }, answers: {} };
  const ctx = { step: "genre", phase: "ideate", base: { text: "Genre?", why: "because", recommended: "platformer" }, answers: {} };

  // T-06 flow alone (the server's `new ClaudeModel()` path): Sonnet question $2 + Opus brief $4.
  const f = fakeClient();
  await withCost({ partyId: "p-flow", agent: "buddy" }, async () => {
    const flow = new ClaudeModel(f as never, { meter: true });
    await flow.refineQuestion(ctx as never);
    await flow.writeBrief(draft as never);
  });
  assert.equal(budgets.party("p-flow").spentUsd(), 6);

  // Director: merge ($4) + its brief model ($4) through the capped client: counted once, not twice.
  const d = fakeClient();
  await withCost({ partyId: "p-dir", agent: "director" }, async () => {
    const dir = new ClaudeDirectorModel(new DirectorMeter(100), d as never);
    await dir.merge({ pitches: [] });
    await dir.brief.writeBrief(draft as never);
  });
  assert.equal(d.calls.length, 2);
  assert.equal(budgets.party("p-dir").spentUsd(), 8);

  // Buddy: its T-06 question writer (Sonnet, on the member's cap) and the consent reader (Haiku).
  const bc = fakeClient();
  await withCost({ partyId: "p-buddy", agent: "buddy", memberId: "m-ben" }, async () => {
    const buddy = new ClaudeBuddyModel(new BuddyMeter(100), bc as never);
    await buddy.flowModel()!.refineQuestion(ctx as never);
    await buddy.consent({ question: "May I post this?", reply: "sure thing" });
  });
  assert.equal(bc.calls.length, 2);
  assert.equal(budgets.party("p-buddy").spentUsd(), 2.1);

  // Publish safety check with no party: the global bucket.
  const s = fakeClient();
  const quiet = setUnscopedWarning(() => undefined);
  try {
    await new ClaudeSafetyClassifier({ client: s as never, capUsd: 100 }).text([{ id: "a", where: "title", text: "hi" }]).catch(() => undefined);
  } finally {
    setUnscopedWarning(quiet);
  }
  assert.equal(s.calls.length, 1);
  assert.ok(budgets.party(GLOBAL_PARTY).spentUsd() > 0, "the safety check's spend is counted");
});

test("gap 1: meterClient records parse and create, and never wraps twice", async () => {
  budgets.reset();
  const f = fakeClient();
  const m = meterClient(f, "x");
  assert.equal(meterClient(m), m);
  assert.ok(isMetered(m));
  await withCost({ partyId: "p2", agent: "producer" }, async () => {
    await m.parse({ model: "claude-opus-5-5" });
    await m.create({ model: "claude-haiku-5-5" });
    await m.parse({ model: "claude-unknown-9" }); // unknown: priced as Opus, never under-counted
  });
  assert.equal(budgets.party("p2").spentUsd(), 8.1);
});

// ------------------------------------------------------------------ gap 2

test("gap 2: spend with no scope is never dropped: party unscoped bucket, else global, with a warning", async () => {
  budgets.reset();
  const warned: string[] = [];
  const prev = setUnscopedWarning((m) => warned.push(m));
  try {
    recordSpend(1.5, "stray call");
    recordSpend(0.25, "stray call", { partyId: "p3" });
    withCost({ agent: "producer" }, () => recordSpend(2)); // a scope with no party: global too
    recordSpend(0); // nothing spent: nothing recorded
    recordSpend(Number.NaN);
  } finally {
    setUnscopedWarning(prev);
  }
  const g = budgets.party(GLOBAL_PARTY).view();
  assert.equal(g.spentUsd, 3.5);
  assert.deepEqual(g.perAgent.map((a) => [a.agent, a.usd]).sort(), [["producer", 2], ["unscoped", 1.5]]);
  const p = budgets.party("p3").view();
  assert.equal(p.spentUsd, 0.25);
  assert.deepEqual(p.perAgent.map((a) => [a.agent, a.label]), [["unscoped", "Not attributed"]]);
  assert.equal(warned.length, 2, "one warning per unscoped cost");
  assert.match(warned[0], /global bucket/);
  assert.match(warned[1], /party p3, unscoped/);
});

// ------------------------------------------------------------------ gap 3

test("gap 3: a job whose estimate does not fit in what is left waits and asks the host, even under 100%", async () => {
  const { b, said } = meter(10);
  b.record({ usd: 9.9, agent: "studio", taskId: "P-01" }); // 99%
  assert.notEqual(b.level(), "full");
  let started = false;
  const job = b.admit({ what: "P-02: Add the dash", taskId: "P-02", usd: 1 }).then((release) => ((started = true), release));
  await tick();
  assert.equal(started, false, "admitted at 99% it would overshoot by its whole cost");
  assert.equal(b.view().waiting[0].usd, 1);
  const ask = said.find((s) => s.to === "m-host" && /waiting/.test(s.text));
  assert.ok(ask);
  assert.match(ask!.text, /it's bigger than what's left of this month's building\. Building pauses until [A-Z][a-z]+ 1, or upgrade your plan\./);
  assert.doesNotMatch(ask!.text, /\$\s?\d|\bbudget|\bcosts?\b/i, "T-48: no money words");
  b.raise(10.5); // still not enough room for $1
  await tick();
  assert.equal(started, false);
  b.raise(11);
  (await job)();
  assert.equal(started, true);
});

test("gap 3: running jobs hold their estimate, so parallel jobs cannot overshoot together", async () => {
  const { b } = meter(3);
  const order: string[] = [];
  const r1 = await b.admit({ what: "a", taskId: "a", usd: 1 });
  const r2 = await b.admit({ what: "b", taskId: "b", usd: 1 });
  assert.equal(b.view().reservedUsd, 2);
  const third = b.admit({ what: "c", taskId: "c", usd: 1.5 }).then((r) => (order.push("c"), r));
  await tick();
  assert.deepEqual(order, [], "$2 held + $1.50 > $3");
  // Task a's real cost comes in (lower than estimated): its hold ends, c now fits.
  b.record({ usd: 0.4, agent: "studio", taskId: "a" });
  r1(); // releasing twice is harmless
  await tick();
  assert.deepEqual(order, ["c"]);
  assert.equal(b.view().reservedUsd, 2.5);
  r2();
  (await third)();
  assert.equal(b.view().reservedUsd, 0);
});

test("gap 3: admitted() uses estimate + spent <= budget and frees the estimate when the run ends", async () => {
  budgets.reset({ taskUsd: 1 });
  const b = budgets.party("p4");
  b.hooks = { board: () => board(2) };
  b.record({ usd: 1.5, agent: "other" });
  const ran: string[] = [];
  const waited: string[] = [];
  const run = admitted(async (c: { taskId: string; task: string; estimateUsd?: number }) => void ran.push(c.taskId), "p4", (c) => waited.push(c.taskId));
  await run({ taskId: "small", task: "small", estimateUsd: 0.4 });
  assert.equal(b.view().reservedUsd, 0, "the run ended: no estimate held");
  const p = run({ taskId: "default", task: "default" }); // one harness task here = $1 > $0.50 left
  await tick();
  assert.deepEqual(ran, ["small"]);
  assert.deepEqual(waited, ["default"]);
  b.raise(4);
  await p;
  assert.deepEqual(ran, ["small", "default"]);
});

test("gap 3: free jobs (dry runs) still start until the budget is used up", async () => {
  const { b } = meter(1);
  await b.admit({ what: "dry", usd: 0 });
  b.record({ usd: 0.99, agent: "studio" });
  await b.admit({ what: "dry", usd: 0 });
  b.record({ usd: 0.01, agent: "studio" });
  let started = false;
  void b.admit({ what: "dry", usd: 0 }).then(() => (started = true));
  await tick();
  assert.equal(started, false);
});

test("gap 3: metered inside admitted, a finished job's real cost is in before its hold ends (no overshoot with parallel jobs)", async () => {
  budgets.reset();
  const b = budgets.party("p5");
  b.hooks = { board: () => board(5) };
  b.record({ usd: 1, agent: "other" });
  const gates = new Map<string, () => void>();
  const ran: string[] = [];
  const inner = async (c: { taskId: string; task: string; estimateUsd?: number }) => {
    ran.push(c.taskId);
    await new Promise<void>((r) => gates.set(c.taskId, r));
    return { status: "passed", cost: { usd: c.taskId === "a" ? 2.5 : 1 } };
  };
  // The order realize.ts uses: admitted(meteredRunner(runner)).
  const run = admitted(meteredRunner(inner, "p5"), "p5");
  const a = run({ taskId: "a", task: "a", estimateUsd: 2 });
  const bb = run({ taskId: "b", task: "b", estimateUsd: 2 });
  await tick();
  const c = run({ taskId: "c", task: "c", estimateUsd: 1.5 });
  await tick();
  assert.deepEqual(ran, ["a", "b"], "$1 + $4 held: c waits");
  gates.get("a")!();
  await a;
  await tick();
  // $1 + $2.50 spent + $2 held (b) + $1.50 = $7 > $5: c still waits (it would start, then overshoot, if the hold ended first).
  assert.deepEqual(ran, ["a", "b"]);
  gates.get("b")!();
  await bb;
  await tick();
  // $4.50 spent: c ($1.50) still does not fit, so it waits for the host.
  assert.deepEqual(ran, ["a", "b"]);
  assert.ok(b.spentUsd() <= 5);
  b.raise(7);
  await tick();
  gates.get("c")!();
  await c;
  assert.deepEqual(ran, ["a", "b", "c"]);
});

test("gap 3: an unreleased hold expires and the waiting job starts", async () => {
  let now = 1_000_000;
  const b = new PartyBudget("p6", new MemoryCostStore(), { now: () => now });
  b.hooks = { board: () => board(2) };
  await b.admit({ what: "leaky", taskId: "x", usd: 1.5 }); // never released, no cost recorded
  let started = false;
  void b.admit({ what: "next", taskId: "y", usd: 1 }).then(() => (started = true));
  await tick();
  assert.equal(started, false);
  now += RESERVATION_TTL_MS + 1;
  b.view(); // any look at the meter drops the expired hold and wakes the line
  await tick();
  assert.equal(started, true);
});

test("gap 1: partyScoped charges calls made outside a scope to the party, and keeps a scope already there", async () => {
  budgets.reset();
  const model = {
    n: 0,
    async plan() {
      recordSpend(1);
      return ++this.n;
    },
  };
  const scoped = partyScoped(model, "p7", "director");
  assert.equal(await scoped.plan(), 1);
  await withCost({ partyId: "p8", agent: "producer" }, () => scoped.plan());
  assert.deepEqual(budgets.party("p7").view().perAgent.map((a) => [a.agent, a.usd]), [["director", 1]]);
  assert.deepEqual(budgets.party("p8").view().perAgent.map((a) => [a.agent, a.usd]), [["producer", 1]]);
  assert.equal(partyScoped(undefined, "p7", "director"), undefined);
});
