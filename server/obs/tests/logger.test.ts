/** T-39: JSON lines with a request id and a party id on every line, levels, child loggers, the console bridge. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bridgeConsole, createLogger, jsonConsoleWanted, Logger, withLogContext } from "../src/logger.ts";
import { sink } from "./helpers.ts";

const fixed = () => new Date("2026-12-17T18:00:00.000Z");

test("every line has time, level, msg, reqId and partyId (null when unknown)", () => {
  const s = sink();
  const log = new Logger({ write: s.write, now: fixed, base: { service: "buildparty" } });
  log.info("server up", { port: 2567 });
  assert.deepEqual(s.lines[0], { time: "2026-12-17T18:00:00.000Z", level: "info", msg: "server up", reqId: null, partyId: null, service: "buildparty", port: 2567 });
});

test("the request context gives reqId and partyId, across awaits; fields and text can name the party", async () => {
  const s = sink();
  const log = new Logger({ write: s.write });
  await withLogContext({ reqId: "r_abc12345", partyId: "p_AbCdEfGhIjKl" }, async () => {
    await new Promise((r) => setTimeout(r, 5));
    log.info("inside");
    log.child({ agent: "director" }).warn("child");
  });
  log.info("party p_ZyXwVuTsRqPo saved");
  log.info("explicit", { partyId: "p_111111111111", reqId: "job-1" });
  assert.deepEqual(s.lines.map((l) => [l.reqId, l.partyId]), [
    ["r_abc12345", "p_AbCdEfGhIjKl"],
    ["r_abc12345", "p_AbCdEfGhIjKl"],
    [null, "p_ZyXwVuTsRqPo"],
    ["job-1", "p_111111111111"],
  ]);
  assert.equal(s.lines[1].agent, "director");
  assert.equal(s.lines[1].level, "warn");
});

test("levels below LOG_LEVEL are dropped", () => {
  const s = sink();
  const log = createLogger({ LOG_LEVEL: "warn" }, { write: s.write });
  log.debug("d");
  log.info("i");
  log.warn("w");
  log.error("e");
  assert.deepEqual(s.lines.map((l) => l.level), ["warn", "error"]);
  assert.equal(log.level, "warn");
});

test("console lines become JSON lines through the bridge, and can be restored", () => {
  const s = sink();
  const restore = bridgeConsole(new Logger({ write: s.write, level: "debug" }));
  try {
    console.log("[buildparty] party %s loaded", "p_AbCdEfGhIjKl");
    console.error(new Error("kaput"));
    console.warn("x", { hostToken: "secret-value" });
  } finally {
    restore();
  }
  assert.equal(s.lines.length, 3);
  assert.equal(s.lines[0].partyId, "p_AbCdEfGhIjKl");
  assert.equal(s.lines[0].msg, "[buildparty] party p_AbCdEfGhIjKl loaded");
  assert.equal(s.lines[1].level, "error");
  assert.equal((s.lines[1].err as { message: string }).message, "kaput");
  assert.equal(s.lines[2].level, "warn");
  assert.ok(!s.raw[2].includes("secret-value"), "objects passed to console are redacted by key");
});

test("JSON console lines in production or with BP_LOG_FORMAT=json", () => {
  assert.equal(jsonConsoleWanted({}), false);
  assert.equal(jsonConsoleWanted({ NODE_ENV: "production" }), true);
  assert.equal(jsonConsoleWanted({ NODE_ENV: "production", BP_LOG_FORMAT: "text" }), false);
  assert.equal(jsonConsoleWanted({ BP_LOG_FORMAT: "json" }), true);
});
