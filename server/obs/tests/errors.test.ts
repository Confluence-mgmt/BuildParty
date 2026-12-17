/**
 * T-39: the ErrorReporter. No SENTRY_DSN: logs only. With one: an envelope to
 * Sentry (a mock fetch and a local mock Sentry here; nothing leaves the
 * machine), redacted, tagged with request and party ids, rate-limited, and a
 * failed send never throws.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { errorReporterFromEnv, LogReporter, MemoryReporter, parseDsn, SentryReporter, type FetchLike } from "../src/errors.ts";
import { Logger, withLogContext } from "../src/logger.ts";
import { sink } from "./helpers.ts";

const DSN = "https://pubkey123@o42.ingest.sentry.io/4507";

test("parseDsn reads key, project and the envelope URL; anything else is not a DSN", () => {
  assert.deepEqual(parseDsn(DSN), { envelopeUrl: "https://o42.ingest.sentry.io/api/4507/envelope/", publicKey: "pubkey123", projectId: "4507", dsn: DSN });
  assert.equal(parseDsn("https://k@self.hosted/sentry/12")?.envelopeUrl, "https://self.hosted/sentry/api/12/envelope/");
  for (const bad of [undefined, "", "nope", "https://o1.ingest.sentry.io/1", "https://k@o1.ingest.sentry.io/abc", "ftp://k@h/1"]) assert.equal(parseDsn(bad), undefined, String(bad));
});

test("without SENTRY_DSN errors go to the logs only, redacted, with request and party ids", () => {
  const s = sink();
  const r = errorReporterFromEnv(new Logger({ write: s.write }), {});
  assert.equal(r.kind, "logs");
  assert.ok(r instanceof LogReporter && !(r instanceof SentryReporter));
  withLogContext({ reqId: "r_req00001", partyId: "p_AbCdEfGhIjKl" }, () => r.capture(new Error("join failed for ana@example.com"), { source: "http", route: "/parties/:id" }));
  assert.equal(s.lines.length, 1);
  assert.equal(s.lines[0].level, "error");
  assert.equal(s.lines[0].reqId, "r_req00001");
  assert.equal(s.lines[0].partyId, "p_AbCdEfGhIjKl");
  assert.ok(!s.raw[0].includes("ana@example.com"));
  const [recent] = r.recent();
  assert.equal(recent.source, "http");
  assert.equal(recent.route, "/parties/:id");
  assert.equal(recent.message, "join failed for [email]");
  assert.equal(recent.partyId, "p_AbCdEfGhIjKl");
});

test("a bad SENTRY_DSN is reported without its value and errors stay in the logs", () => {
  const s = sink();
  const r = errorReporterFromEnv(new Logger({ write: s.write }), { SENTRY_DSN: "not-a-dsn-but-secret" });
  assert.equal(r.kind, "logs");
  assert.match(s.raw[0], /SENTRY_DSN is not a Sentry DSN/);
  assert.ok(!s.raw[0].includes("not-a-dsn-but-secret"));
});

test("with SENTRY_DSN each error is sent as a redacted envelope (mock fetch)", async () => {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return { status: 200 };
  };
  const s = sink();
  const r = errorReporterFromEnv(new Logger({ write: s.write }), { SENTRY_DSN: DSN, NODE_ENV: "production", BP_VERSION: "1.2.3" }, { fetch });
  assert.equal(r.kind, "sentry");
  const err = new Error("token Bearer abcdefghij123 rejected for bo@example.com");
  withLogContext({ reqId: "r_req00002", partyId: "p_AbCdEfGhIjKl" }, () => r.capture(err, { source: "http", route: "/x", hostToken: "zzz-secret" }));
  await r.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://o42.ingest.sentry.io/api/4507/envelope/");
  assert.match(calls[0].headers["x-sentry-auth"], /sentry_key=pubkey123/);
  const [header, item, payload] = calls[0].body.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(header.dsn, DSN);
  assert.equal(item.type, "event");
  assert.equal(item.length, Buffer.byteLength(JSON.stringify(payload)));
  assert.equal(payload.event_id, header.event_id);
  assert.equal(payload.environment, "production");
  assert.equal(payload.release, "1.2.3");
  assert.deepEqual(payload.tags, { source: "http", request_id: "r_req00002", party_id: "p_AbCdEfGhIjKl", route: "/x" });
  assert.equal(payload.exception.values[0].type, "Error");
  assert.ok(payload.exception.values[0].stacktrace.frames.length > 0);
  assert.equal(payload.extra.hostToken, "[redacted]");
  const all = calls[0].body;
  assert.ok(!all.includes("abcdefghij123") && !all.includes("bo@example.com") && !all.includes("zzz-secret"), all);
  assert.equal(r.recent()[0].eventId, payload.event_id);
});

test("Sentry down: nothing throws, one warning per minute, the error is still logged; sends are rate-limited", async () => {
  let now = 1_000_000;
  let n = 0;
  const fetch: FetchLike = async () => {
    n++;
    throw new Error("ECONNREFUSED");
  };
  const s = sink();
  const r = new SentryReporter(new Logger({ write: s.write }), { dsn: parseDsn(DSN)!, fetch, perMinute: 3, now: () => now });
  for (let i = 0; i < 5; i++) r.capture(new Error(`e${i}`));
  await r.flush();
  assert.equal(n, 3, "3 per minute");
  assert.equal(s.lines.filter((l) => l.level === "error").length, 5, "every error logged");
  assert.equal(s.lines.filter((l) => l.msg === "error report not sent to Sentry").length, 1);
  now += 61_000;
  r.capture(new Error("later"));
  await r.flush();
  assert.equal(n, 4, "a new minute, a new allowance");
  assert.equal(r.recent(2).map((e) => e.message).join(), "later,e4");
});

test("a real HTTP round trip to a local mock Sentry", async () => {
  const got: string[] = [];
  const srv = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      got.push(`${req.method} ${req.url} ${b.split("\n").length}`);
      res.writeHead(200).end("{}");
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const { port } = srv.address() as AddressInfo;
  const r = errorReporterFromEnv(new Logger({ write: () => undefined }), { SENTRY_DSN: `http://key@127.0.0.1:${port}/9` });
  r.capture(new Error("hello"));
  await r.flush();
  srv.close();
  assert.deepEqual(got, ["POST /api/9/envelope/ 4"]);
});

test("MemoryReporter keeps captures for tests", () => {
  const m = new MemoryReporter();
  m.capture("plain string", { source: "room" });
  assert.equal(m.captured[0].err.message, "plain string");
  assert.equal(m.recent()[0].source, "room");
});
