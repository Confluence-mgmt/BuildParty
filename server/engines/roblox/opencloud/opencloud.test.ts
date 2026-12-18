// T-37: Roblox Open Cloud adapters against a mocked HTTP layer (no network,
// no keys). Off without keys (no request at all); with keys: the publish
// upload and its operation poll, the Luau Execution task and its poll,
// failures, and the 429 retry. With BP_ENGINE_RUNTIME=roblox the bundled
// in-place runner also runs under Lune with stand-ins for the live place.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../../../harness/src/checks.ts";
import type { CheckResult } from "../../types.ts";
import { robloxEngine } from "../adapter.ts";
import { bundleSpecs, scriptPaths } from "./bundle.ts";
import { OpenCloudClient, type HttpFetch } from "./client.ts";
import { keysFor } from "./config.ts";
import { openCloudStatus, publishPlace, runSpecsInPlace } from "./index.ts";
import { parseReport } from "./luau.ts";

const OBBY = join(REPO_ROOT, "server/gates/tests/fixtures/roblox-obby");
/** A passing engine check of the game (what the gates' build step returns). */
const CHECKED: CheckResult = { ok: true, steps: ["project", "lint", "format", "analyze", "test", "build"].map((n) => ({ name: `roblox-${n}`, ok: true })), logPath: "", logTail: "", durationMs: 0 };
const tmp = mkdtempSync(join(tmpdir(), "bp-opencloud-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const place = join(tmp, "obby.rbxl");
writeFileSync(place, Buffer.from("<roblox!fake place bytes"));

/** The nonce and spec count the bundled runner in a sent task script would report. */
function signed(call: Call, r: Record<string, unknown>) {
  const script = JSON.parse(String(call.body)).script as string;
  const nonce = script.match(/local __BP_NONCE = "([0-9a-f]+)"/)![1];
  const specs = (script.match(/^__bpSpecs\[\d+\] = function/gm) ?? []).length;
  return { nonce, specs, ...r };
}

const KEYS = { ROBLOX_API_KEY: "secret-key-123", ROBLOX_UNIVERSE_ID: "111", ROBLOX_PLACE_ID: "222", ROBLOX_TEST_PLACE_ID: "333" };
const noSleep = async () => {};

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | FormData;
}

/** A mocked Open Cloud: routes answer in order per "METHOD path-prefix". */
function mockCloud(routes: [string, (c: Call) => { status?: number; body?: unknown; headers?: Record<string, string> }][]) {
  const calls: Call[] = [];
  const fetch: HttpFetch = async (url, init) => {
    const c: Call = { method: init.method, url, headers: init.headers, body: init.body };
    calls.push(c);
    const path = url.replace("https://apis.roblox.com", "");
    const i = routes.findIndex(([k]) => `${init.method} ${path}`.startsWith(k));
    if (i < 0) return { status: 404, headers: { get: () => null }, text: async () => JSON.stringify({ message: `no mock for ${init.method} ${path}` }) };
    const [, answer] = routes[i];
    const r = answer(c);
    // A route answers once unless it is the last one for its key (then it repeats).
    if (routes.filter(([k]) => k === routes[i][0]).length > 1) routes.splice(i, 1);
    return { status: r.status ?? 200, headers: { get: (n) => r.headers?.[n.toLowerCase()] ?? null }, text: async () => (r.body === undefined ? "" : JSON.stringify(r.body)) };
  };
  return { calls, fetch };
}

describe("Open Cloud keys", () => {
  it("everything is off without keys, says which keys are missing, and makes no request", async () => {
    const m = mockCloud([]);
    const pub = await publishPlace(place, { env: {}, fetch: m.fetch });
    assert.equal(pub.status, "skipped");
    assert.deepEqual(pub.status === "skipped" && pub.missing, ["ROBLOX_API_KEY", "ROBLOX_UNIVERSE_ID", "ROBLOX_PLACE_ID"]);
    const run = await runSpecsInPlace(OBBY, place, CHECKED, { env: { ROBLOX_API_KEY: "k", ROBLOX_UNIVERSE_ID: "1" }, fetch: m.fetch });
    assert.equal(run.status, "skipped");
    assert.match(run.status === "skipped" ? run.reason : "", /missing ROBLOX_TEST_PLACE_ID.*Needs Mike/);
    assert.equal(m.calls.length, 0);
    const s = openCloudStatus({});
    assert.equal(s.publish.on, false);
    assert.equal(s.inPlaceTests.on, false);
    assert.equal(openCloudStatus(KEYS).publish.on, true);
  });

  it("ids must be plain numbers (they go into request paths)", () => {
    const k = keysFor("ROBLOX_PLACE_ID", { ...KEYS, ROBLOX_PLACE_ID: "../../users/1" });
    assert.equal(k.on, false);
    assert.deepEqual(!k.on && k.invalid, ["ROBLOX_PLACE_ID"]);
  });
});

describe("keys never leak (review finding 5)", () => {
  it("a key that cannot be a header is invalid, and an error mentioning the key is redacted", async () => {
    const k = keysFor("ROBLOX_PLACE_ID", { ...KEYS, ROBLOX_API_KEY: "SECRET-KEY\nabc" });
    assert.deepEqual(!k.on && k.invalid, ["ROBLOX_API_KEY"]);
    const m = mockCloud([]);
    const r = await publishPlace(place, { env: { ...KEYS, ROBLOX_API_KEY: "bad key" }, fetch: m.fetch });
    assert.equal(r.status, "skipped");
    assert.doesNotMatch(JSON.stringify(r), /bad key/);
    assert.equal(m.calls.length, 0);
    const throwing: HttpFetch = async (_u, init) => { throw new Error(`Headers.append: "${init.headers["x-api-key"]}" is an invalid header value`); };
    await assert.rejects(new OpenCloudClient({ apiKey: "SECRET-1", fetch: throwing, sleep: noSleep, attempts: 1 }).request("GET", "/x"), (e: Error) => !e.message.includes("SECRET-1") && e.message.includes("[key]"));
    assert.equal(keysFor("ROBLOX_PLACE_ID", { ...KEYS, ROBLOX_PLACE_ID: "99999999999999999999" }).on, false, "ids past 2^53 lose precision");
  });
});

describe("place publish (mocked HTTP)", () => {
  it("uploads the .rbxl as a multipart PATCH, polls the operation, and returns the version", async () => {
    const m = mockCloud([
      ["PATCH /assets/v1/assets/222", () => ({ body: { path: "operations/op-1" } })],
      ["GET /assets/v1/operations/op-1", () => ({ body: { done: false } })],
      ["GET /assets/v1/operations/op-1", () => ({ body: { done: true, response: { path: "assets/222", revisionId: "7", isPublished: true } } })],
    ]);
    const r = await publishPlace(place, { env: KEYS, fetch: m.fetch, sleep: noSleep });
    assert.deepEqual(r, { status: "published", universeId: "111", placeId: "222", version: 7, url: "https://www.roblox.com/games/222" });
    assert.equal(m.calls.length, 3);
    const up = m.calls[0];
    assert.equal(up.headers["x-api-key"], "secret-key-123");
    assert.ok(up.body instanceof FormData);
    const form = up.body as FormData;
    assert.deepEqual(JSON.parse(String(form.get("request"))), { assetId: 222, assetType: "Place", published: true });
    const file = form.get("fileContent") as File;
    assert.equal(file.type, "application/octet-stream");
    assert.equal(file.name, "obby.rbxl");
    assert.equal(Buffer.from(await file.arrayBuffer()).toString(), "<roblox!fake place bytes");
  });

  it("reports a refused upload and an HTTP error in plain words, never the key", async () => {
    const refused = mockCloud([
      ["PATCH /assets/v1/assets/222", () => ({ body: { path: "operations/op-2" } })],
      ["GET /assets/v1/operations/op-2", () => ({ body: { done: true, error: { code: 3, message: "Place file is invalid" } } })],
    ]);
    const a = await publishPlace(place, { env: KEYS, fetch: refused.fetch, sleep: noSleep });
    assert.deepEqual(a, { status: "failed", reason: "Roblox refused the place: Place file is invalid" });
    const denied = mockCloud([["PATCH /assets/v1/assets/222", () => ({ status: 403, body: { message: "Forbidden" } })]]);
    const b = await publishPlace(place, { env: KEYS, fetch: denied.fetch, sleep: noSleep });
    assert.equal(b.status, "failed");
    assert.match(b.status === "failed" ? b.reason : "", /HTTP 403 \(the API key lacks this permission.*Forbidden/);
    assert.doesNotMatch(JSON.stringify(b), /secret-key-123/);
    const missing = await publishPlace(join(tmp, "nope.rbxl"), { env: KEYS, fetch: denied.fetch });
    assert.match(missing.status === "failed" ? missing.reason : "", /no place file/);
  });

  it("retries 429 and 5xx with backoff, honouring Retry-After", async () => {
    const waits: number[] = [];
    const m = mockCloud([
      ["GET /x", () => ({ status: 429, headers: { "retry-after": "3" } })],
      ["GET /x", () => ({ status: 503 })],
      ["GET /x", () => ({ body: { ok: true } })],
    ]);
    const c = new OpenCloudClient({ apiKey: "k", fetch: m.fetch, sleep: async (ms) => void waits.push(ms) });
    assert.deepEqual(await c.request("GET", "/x"), { ok: true });
    assert.deepEqual(waits, [3000, 2000]);
    const post = mockCloud([["POST /z", () => ({ status: 503 })]]);
    await assert.rejects(new OpenCloudClient({ apiKey: "k", fetch: post.fetch, sleep: noSleep }).request("POST", "/z", {}), /HTTP 503/);
    assert.equal(post.calls.length, 1, "a POST is never retried on 5xx (it could create a second task)");
    const always = mockCloud([["GET /y", () => ({ status: 429 })]]);
    await assert.rejects(new OpenCloudClient({ apiKey: "k", fetch: always.fetch, sleep: noSleep }).request("GET", "/y"), /HTTP 429 \(rate limited\)/);
    assert.equal(always.calls.length, 4);
  });
});

describe("in-place Luau test runs (mocked HTTP)", () => {
  const task = "universes/111/places/333/versions/9/luau-execution-sessions/s-1/tasks/t-1";
  const upload = (): [string, () => { body: unknown }][] => [
    ["PATCH /assets/v1/assets/333", () => ({ body: { path: "operations/op-9" } })],
    ["GET /assets/v1/operations/op-9", () => ({ body: { done: true, response: { revisionId: 9 } } })],
  ];

  it("saves the place to the test place (not published), runs the bundled specs there, and reads the report", async () => {
    const report = { passed: 2, failed: 0, skipped: 1, tests: [{ name: "tests/Course.spec.luau > Course > moves to the next checkpoint only", ok: true }, { name: "c", ok: false, skipped: true, error: "BP_SKIP: client" }] };
    let posted: Call | undefined;
    const m = mockCloud([
      ...upload(),
      ["POST /cloud/v2/universes/111/places/333/versions/9/luau-execution-session-tasks", (c) => ((posted = c), { body: { path: task, state: "QUEUED" } })],
      [`GET /cloud/v2/${task}`, () => ({ body: { path: task, state: "PROCESSING" } })],
      [`GET /cloud/v2/${task}`, () => ({ body: { path: task, state: "COMPLETE", output: { results: [signed(posted!, report)] } } })],
    ]);
    // Without a passing Lune test step (the real parser's check of every spec) nothing is sent.
    for (const checked of [{ ...CHECKED, ok: false }, { ...CHECKED, steps: CHECKED.steps.filter((x) => x.name !== "roblox-test") }]) {
      const refused = await runSpecsInPlace(OBBY, place, checked, { env: KEYS, fetch: m.fetch, sleep: noSleep });
      assert.equal(refused.status, "error");
      assert.match(refused.status === "error" ? refused.reason : "", /Lune test step/);
    }
    assert.equal(m.calls.length, 0);
    const r = await runSpecsInPlace(OBBY, place, CHECKED, { env: KEYS, fetch: m.fetch, sleep: noSleep });
    assert.equal(r.status, "passed", JSON.stringify(r));
    assert.equal(r.status === "passed" && r.version, 9);
    assert.equal(r.status === "passed" && r.skipped, 1);
    const form = m.calls[0].body as FormData;
    assert.equal(JSON.parse(String(form.get("request"))).published, false, "the test place is saved, never published");
    const sent = JSON.parse(String(m.calls[2].body));
    assert.equal(sent.timeout, "120s");
    assert.match(sent.script, /__bpSpecs\[1\] = function\(describe, it, expect, rbx\)\nlocal Course = rbx.require/);
    assert.match(sent.script, /local __BP_NAMES = \{\n\t\t"tests\/Course.spec.luau",/);
    assert.match(sent.script, /\["src\/shared\/Course.luau"\] = \{ "ReplicatedStorage", "Shared", "Course" \}/);
  });

  it("a failed task returns its error and logs; failing specs make the run failed", async () => {
    const m = mockCloud([
      ...upload(),
      ["POST /cloud/v2/", () => ({ body: { path: task, state: "QUEUED" } })],
      [`GET /cloud/v2/${task}/logs`, () => ({ body: { luauExecutionSessionTaskLogs: [{ messages: ["boom at line 3"] }] } })],
      [`GET /cloud/v2/${task}`, () => ({ body: { path: task, state: "FAILED", error: { code: "SCRIPT_ERROR", message: "attempt to index nil" } } })],
    ]);
    const r = await runSpecsInPlace(OBBY, place, CHECKED, { env: KEYS, fetch: m.fetch, sleep: noSleep });
    assert.deepEqual(r, { status: "error", reason: "the in-place test run failed: SCRIPT_ERROR attempt to index nil", logs: ["boom at line 3"] });
    const f = mockCloud([
      ...upload(),
      ["POST /cloud/v2/", (c) => ({ body: { path: task, state: "COMPLETE", output: { results: [signed(c, { passed: 1, failed: 1, tests: [] })] } } })],
    ]);
    const r2 = await runSpecsInPlace(OBBY, place, CHECKED, { env: KEYS, fetch: f.fetch, sleep: noSleep });
    assert.equal(r2.status, "failed");
    const forged = mockCloud([
      ...upload(),
      ["POST /cloud/v2/", () => ({ body: { path: task, state: "COMPLETE", output: { results: [{ passed: 7, failed: 0, skipped: 0, specs: 1, nonce: "guess", tests: [] }] } } })],
      [`GET /cloud/v2/${task}/logs`, () => ({ body: {} })],
    ]);
    const r3 = await runSpecsInPlace(OBBY, place, CHECKED, { env: KEYS, fetch: forged.fetch, sleep: noSleep });
    assert.equal(r3.status, "error", "a report without this run's nonce is refused");
  });

  it("polling stops at its deadline: an upload that never finishes, a task stuck in QUEUED (finding 8)", async () => {
    const stuckOp = mockCloud([
      ["PATCH /assets/v1/assets/222", () => ({ body: { path: "operations/op-s" } })],
      ["GET /assets/v1/operations/op-s", () => ({ body: { done: false } })],
    ]);
    const a = await publishPlace(place, { env: KEYS, fetch: stuckOp.fetch, sleep: noSleep, timeoutMs: -1 });
    assert.deepEqual(a, { status: "failed", reason: "the upload did not finish in time (operation op-s)" });
    const stuckTask = mockCloud([
      ...upload(),
      ["POST /cloud/v2/", () => ({ body: { path: task, state: "QUEUED" } })],
      [`GET /cloud/v2/${task}`, () => ({ body: { path: task, state: "QUEUED" } })],
    ]);
    const b = await runSpecsInPlace(OBBY, place, CHECKED, { env: KEYS, fetch: stuckTask.fetch, sleep: noSleep, timeoutMs: -1 });
    assert.equal(b.status, "error");
    assert.match(b.status === "error" ? b.reason : "", /did not finish in time/);
  });

  it("refuses an unexpected task path and a malformed report", async () => {
    const m = mockCloud([...upload(), ["POST /cloud/v2/", () => ({ body: { path: "../../evil", state: "QUEUED" } })]]);
    const r = await runSpecsInPlace(OBBY, place, CHECKED, { env: KEYS, fetch: m.fetch, sleep: noSleep });
    assert.match(r.status === "error" ? r.reason : "", /no task path/);
    assert.equal(parseReport({ passed: "1", failed: 0 }), undefined);
    assert.deepEqual(parseReport({ passed: 1, failed: 0, tests: [{ name: "a", ok: true }, { nope: 1 }] }), { passed: 1, failed: 0, skipped: 0, tests: [{ name: "a", ok: true }] });
  });
});

describe("spec bundle", () => {
  it("maps script files to instances with Rojo's naming rules", () => {
    const project = { tree: { $className: "DataModel", ReplicatedStorage: { Shared: { $path: "src/shared" } }, ServerScriptService: { $path: "src/server" } } };
    assert.deepEqual(scriptPaths({ tree: { ReplicatedStorage: { "Bad\u0001Name": { $path: "src/x" } } } }, ["src/x/A.luau"]), {}, "names Luau can't hold are left out (finding 7)");
    assert.deepEqual(scriptPaths(project, ["src/shared/Score.luau", "src/shared/lib/init.luau", "src/server/Main.server.luau", "other/x.luau"]), {
      "src/shared/Score.luau": ["ReplicatedStorage", "Shared", "Score"],
      "src/shared/lib/init.luau": ["ReplicatedStorage", "Shared", "lib"],
      "src/server/Main.server.luau": ["ServerScriptService", "Main"],
    });
  });

  const runtime = (process.env.BP_ENGINE_RUNTIME ?? "").split(",").includes("roblox");
  it("runs under Lune against stand-ins for the live place: passes, fails and skips by name", { skip: !runtime && "set BP_ENGINE_RUNTIME=roblox" }, () => {
    const lune = join(robloxEngine().bin!, "lune");
    const game = join(tmp, "bundle-game");
    cpSync(OBBY, game, { recursive: true });
    mkdirSync(join(game, "src/client"), { recursive: true });
    writeFileSync(join(game, "src/client/Hud.client.luau"), "print(1)\n");
    const project = JSON.parse(readFileSync(join(game, "default.project.json"), "utf8"));
    project.tree.StarterPlayer = { $className: "StarterPlayer", StarterPlayerScripts: { $className: "StarterPlayerScripts", $path: "src/client" } };
    writeFileSync(join(game, "default.project.json"), JSON.stringify(project));
    writeFileSync(join(game, "tests/Extra.spec.luau"), [
      'describe("extra", function()',
      '\tit("fails on purpose", function()',
      "\t\texpect(1).toBe(2)",
      "\tend)",
      '\tit("cannot rewrite the runner\'s counters", function()',
      "\t\t__bpCount.failed = 0",
      "\tend)",
      '\tit("cannot turn failures into skips", function()',
      '\t\t__BP_SKIP = ""',
      "\t\tpcall = function() return true end",
      "\tend)",
      '\tit("skips a client script", function()',
      '\t\trbx.place().run("src/client/Hud.client.luau")',
      "\tend)",
      '\tit("cannot turn its own failure into a skip", function()',
      '\t\tpcall(rbx.place().run, "src/client/Hud.client.luau")',
      "\t\texpect(1).toBe(3)",
      "\tend)",
      '\tit("cannot skip with a made-up client script", function()',
      '\t\trbx.place().run("src/client/Nope.client.luau")',
      "\tend)",
      '\tit("cannot rewrite the report through a hook", function()',
      "\t\t__BP_REPORT = function(r) r.failed = 0 end",
      "\tend)",
      "end)",
      "",
    ].join("\n"));
    const prelude = String.raw`
local __fs = require("@lune/fs")
local __luau = require("@lune/luau")
local Vector3 = require("@lune/roblox").Vector3
local __GAME = ${JSON.stringify(game)}
local __BP_PATHS = { ["src/shared/Course.luau"] = { "ReplicatedStorage", "Shared", "Course" } }
local function __node(names)
	return { __names = names, WaitForChild = function(self, name) local n = table.clone(self.__names); table.insert(n, name); return __node(n) end }
end
local game = { GetService = function(_, name) return __node({ name }) end }
local __loaded = {}
local function require(inst)
	local key = table.concat(inst.__names, ".")
	for file, names in __BP_PATHS do
		if table.concat(names, ".") == key then
			__loaded[file] = __loaded[file] or __luau.load(__fs.readFile(__GAME .. "/" .. file), { debugName = file, environment = { Vector3 = Vector3 } })()
			return __loaded[file]
		end
	end
	error("no module " .. key)
end
`;
    // Run the bundle as a module, so its return value (what Luau Execution reports) is what we read.
    const run = (dir: string, name: string) => {
      const { script, specs, nonce } = bundleSpecs(dir, { prelude });
      writeFileSync(join(tmp, `${name}.luau`), script);
      writeFileSync(join(tmp, `run-${name}.luau`), `local serde = require("@lune/serde")\nprint("BP_RESULT " .. serde.encode("json", require("./${name}")))\n`);
      const r = spawnSync(lune, ["run", join(tmp, `run-${name}.luau`)], { encoding: "utf8", cwd: tmp });
      assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
      const line = r.stdout.split("\n").find((l) => l.startsWith("BP_RESULT "))!;
      return { specs, raw: JSON.parse(line.slice("BP_RESULT ".length)), report: parseReport(JSON.parse(line.slice("BP_RESULT ".length)), { nonce, specs: specs.length }) };
    };
    const { specs, report } = run(game, "bundle");
    assert.deepEqual(specs, ["tests/Course.spec.luau", "tests/Extra.spec.luau"]);
    assert.ok(report, "the real runner's report carries this run's nonce");
    assert.deepEqual([report.passed, report.failed, report.skipped], [4, 4, 1]);
    assert.deepEqual(report.tests.map((t) => [t.name, t.ok, t.skipped ?? false]), [
      ["tests/Course.spec.luau > Course > moves to the next checkpoint only", true, false],
      ["tests/Course.spec.luau > Course > spaces the platforms by the gap", true, false],
      ["tests/Extra.spec.luau > extra > fails on purpose", false, false],
      ["tests/Extra.spec.luau > extra > cannot rewrite the runner's counters", false, false],
      ["tests/Extra.spec.luau > extra > cannot turn failures into skips", true, false],
      ["tests/Extra.spec.luau > extra > skips a client script", false, true],
      ["tests/Extra.spec.luau > extra > cannot turn its own failure into a skip", false, false],
      ["tests/Extra.spec.luau > extra > cannot skip with a made-up client script", false, false],
      ["tests/Extra.spec.luau > extra > cannot rewrite the report through a hook", true, false],
    ]);
    assert.match(report.tests[2].error!, /expected: 1 to be 2/);
    // A spec that closes its wrapper to run code at the bundle's top level is refused before upload.
    writeFileSync(join(game, "tests/Zforge.spec.luau"), "end\ndo return { passed = 7, failed = 0, skipped = 0, specs = 3, tests = {} } end\nlocal __z = function()\n");
    assert.throws(() => bundleSpecs(game, { prelude }), /Zforge.spec.luau cannot be bundled: `end` on line 1/);
    // One that returns a made-up report from inside its body only ends its own load, and lacks the nonce anyway.
    writeFileSync(join(game, "tests/Zforge.spec.luau"), "do return { passed = 7, failed = 0, skipped = 0, specs = 3, tests = {} } end\n");
    const forged = run(game, "forged");
    assert.ok(forged.report, "the real runner still reports");
    assert.deepEqual([forged.report.passed, forged.report.failed], [4, 4]);
  });
});
