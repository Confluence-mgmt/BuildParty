/**
 * T-39: mountObs on an Express app: request ids, party ids on every line,
 * per-route latency and errors, admin-only /metrics and /api/admin/health,
 * thrown errors reported, access logs with no secrets.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { MemoryReporter } from "../src/errors.ts";
import { Logger } from "../src/logger.ts";
import { mountObs, type Obs } from "../src/mount.ts";
import { express, listen, sink, sleep } from "./helpers.ts";

const s = sink();
const reporter = new MemoryReporter();
const METRICS_TOKEN = "m".repeat(24);
let srv: { base: string; close(): Promise<void> };
let obs: Obs;
const root = mkdtempSync(join(tmpdir(), "bp-obs-mount-"));

before(async () => {
  const app = express();
  obs = mountObs(app, {
    store: { sqlite: { prepare: () => ({ get: () => undefined, all: () => [] }) }, partyIds: () => [] },
    room: () => undefined,
    config: { databasePath: join(root, "db.sqlite"), gamesDir: join(root, "games"), playDir: join(root, "play") },
    accountFor: ((req: { headers: Record<string, string> }) => {
      const who = req.headers["x-test-account"];
      return who ? { isAdmin: who === "admin" } : undefined;
    }) as never,
    env: { METRICS_TOKEN },
    logger: new Logger({ write: s.write, level: "debug" }),
    reporter,
  });
  app.get("/parties/:id", (req: { params: { id: string } }, res: { json(b: unknown): void }) => {
    new Logger({ write: s.write }).info("inside the handler");
    res.json({ id: req.params.id });
  });
  app.get("/boom", () => {
    throw new Error("kaput for eve@example.com");
  });
  app.get("/slow-fail", (_req: unknown, res: { status(n: number): { json(b: unknown): void } }) => void res.status(503).json({ error: "off" }));
  await sleep(5); // the error middleware is added on the next tick
  srv = await listen(app);
});
after(async () => {
  await srv.close();
});

test("a request id comes back and is on every line of the request, with the party id from the path", async () => {
  const t = randomBytes(32).toString("base64url");
  const r = await fetch(`${srv.base}/parties/p_AbCdEfGhIjKl?token=${t}`);
  const reqId = r.headers.get("x-request-id")!;
  assert.match(reqId, /^r_[A-Za-z0-9_-]{12}$/);
  await sleep(10);
  const mine = s.lines.filter((l) => l.reqId === reqId);
  assert.deepEqual(mine.map((l) => l.msg), ["inside the handler", "http"]);
  for (const l of mine) assert.equal(l.partyId, "p_AbCdEfGhIjKl");
  const access = mine[1];
  assert.equal(access.route, "/parties/:id");
  assert.equal(access.status, 200);
  assert.equal(typeof access.ms, "number");
  assert.ok(!JSON.stringify(s.lines).includes(t), "the token in the query string never reaches a log line");
  // A well-formed incoming id is kept (a proxy's); a bad one is replaced.
  assert.equal((await fetch(`${srv.base}/parties/x`, { headers: { "x-request-id": "edge-12345678" } })).headers.get("x-request-id"), "edge-12345678");
  assert.notEqual((await fetch(`${srv.base}/parties/x`, { headers: { "x-request-id": "bad id!" } })).headers.get("x-request-id"), "bad id");
});

test("/metrics and /api/admin/health: 401 signed out, 403 for a non-admin, 200 for an admin or the scrape token", async () => {
  for (const path of ["/metrics", "/api/admin/health"]) {
    assert.equal((await fetch(srv.base + path)).status, 401, path);
    assert.equal((await fetch(srv.base + path, { headers: { "x-test-account": "ana" } })).status, 403, path);
    assert.equal((await fetch(srv.base + path, { headers: { authorization: "Bearer wrong-token-of-24-chars!" } })).status, 401, path);
    assert.equal((await fetch(srv.base + path, { headers: { "x-test-account": "admin" } })).status, 200, path);
    assert.equal((await fetch(srv.base + path, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } })).status, 200, path);
  }
  const m = await fetch(`${srv.base}/metrics`, { headers: { "x-test-account": "admin" } });
  assert.match(m.headers.get("content-type") ?? "", /^text\/plain; version=0\.0\.4/);
});

test("per-route latency and 5xx; a thrown error is reported with its request and party ids", async () => {
  await fetch(`${srv.base}/boom?party=p_ZyXwVuTsRqPo`);
  await fetch(`${srv.base}/slow-fail`);
  await fetch(`${srv.base}/no/such/thing`);
  await fetch(`${srv.base}/play/some-game/index.html`);
  await sleep(10);
  const text = await (await fetch(`${srv.base}/metrics`, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } })).text();
  for (const want of [
    /^bp_http_requests_total\{method="GET",route="\/parties\/:id",status="200"\} [1-9]/m,
    /^bp_http_requests_total\{method="GET",route="\/boom",status="500"\} 1$/m,
    /^bp_http_errors_total\{method="GET",route="\/boom",status="500"\} 1$/m,
    /^bp_http_errors_total\{method="GET",route="\/slow-fail",status="503"\} 1$/m,
    /^bp_http_requests_total\{method="GET",route="static",status="404"\} 1$/m,
    /^bp_http_requests_total\{method="GET",route="\/play\/\*",status="404"\} 1$/m,
    /^bp_http_requests_total\{method="GET",route="\/metrics",status="401"\} 2$/m,
    /^bp_http_request_duration_seconds_count\{method="GET",route="\/parties\/:id"\} [1-9]/m,
    /^bp_errors_reported_total\{source="http"\} 1$/m,
    /^bp_process_uptime_seconds \d+$/m,
    /^bp_build_info\{version="dev",node="v\d+[^"]*",errors_to="memory"\} 1$/m,
  ]) assert.match(text, want);
  assert.equal(reporter.captured.length, 1);
  const { err, ctx } = reporter.captured[0];
  assert.equal(err.message, "kaput for eve@example.com");
  assert.equal(ctx.route, "/boom");
  const recent = reporter.recent()[0];
  assert.equal(recent.partyId, "p_ZyXwVuTsRqPo");
  assert.match(String(recent.reqId), /^r_/);
  assert.equal(recent.message, "kaput for [email]");
});

test("the health JSON has uptime, the key metrics, recent errors and disk use", async () => {
  const h = (await (await fetch(`${srv.base}/api/admin/health`, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } })).json()) as Record<string, any>;
  assert.equal(h.ok, true);
  assert.equal(typeof h.uptimeSeconds, "number");
  assert.equal(h.errorsTo, "memory");
  assert.deepEqual(Object.keys(h.metrics).sort(), ["gameServers", "gateFailures", "http", "members", "parties", "players", "process", "reloads", "spend", "tasks"]);
  assert.ok(h.metrics.http.requests > 0);
  assert.ok(h.metrics.http.errors >= 2);
  assert.equal(h.recentErrors[0].message, "kaput for [email]");
  assert.deepEqual(h.disk.folders.map((f: { name: string }) => f.name), ["database", "game repos", "screenshots", "world saves", "builds"]);
  assert.ok(h.disk.volume.totalBytes > 0);
  assert.equal(obs.reporter, reporter);
});
