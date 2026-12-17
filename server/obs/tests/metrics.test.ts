/** T-39: the Prometheus text format, labels, histograms, collectors and the series cap. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SERIES, Registry } from "../src/metrics.ts";

test("counters, gauges and histograms render in the Prometheus text format", async () => {
  const reg = new Registry();
  const c = reg.counter("bp_things_total", "Things", ["kind"]);
  c.inc({ kind: "a" });
  c.inc({ kind: "a" }, 2);
  c.inc({ kind: 'q"\\\n' });
  reg.gauge("bp_level", "Level").set(undefined, 7.5);
  const h = reg.histogram("bp_wait_seconds", "Wait", ["route"], [0.1, 1]);
  h.observe({ route: "/x" }, 0.05);
  h.observe({ route: "/x" }, 0.5);
  h.observe({ route: "/x" }, 3);
  let collected = 0;
  reg.collect(() => {
    collected++;
    reg.gauge("bp_level", "Level").set(undefined, 9);
  });
  const text = await reg.metricsText();
  assert.equal(collected, 1);
  assert.ok(text.endsWith("\n"));
  const lines = text.split("\n");
  for (const want of [
    "# HELP bp_things_total Things",
    "# TYPE bp_things_total counter",
    'bp_things_total{kind="a"} 3',
    'bp_things_total{kind="q\\"\\\\\\n"} 1',
    "# TYPE bp_level gauge",
    "bp_level 9",
    "# TYPE bp_wait_seconds histogram",
    'bp_wait_seconds_bucket{route="/x",le="0.1"} 1',
    'bp_wait_seconds_bucket{route="/x",le="1"} 2',
    'bp_wait_seconds_bucket{route="/x",le="+Inf"} 3',
    'bp_wait_seconds_sum{route="/x"} 3.55',
    'bp_wait_seconds_count{route="/x"} 3',
  ]) assert.ok(lines.includes(want), `missing: ${want}\n${text}`);
  assert.equal(h.quantile(0.5), 1);
  assert.equal(h.quantile(0.99), Infinity);
});

test("bad names, unknown labels, counters going down and shape clashes are refused", () => {
  const reg = new Registry();
  assert.throws(() => reg.counter("bad name", "x"));
  assert.throws(() => reg.histogram("h", "x", ["le"]));
  const c = reg.counter("c_total", "x", ["a"]);
  assert.throws(() => c.inc({ b: "1" }));
  assert.throws(() => c.inc({ a: "1" }, -1));
  assert.equal(reg.counter("c_total", "x", ["a"]), c, "same shape gives the same metric");
  assert.throws(() => reg.gauge("c_total", "x", ["a"]));
});

test("a metric holds at most MAX_SERIES label sets; the rest fold into other", () => {
  const reg = new Registry();
  const c = reg.counter("many_total", "x", ["route"]);
  for (let i = 0; i < MAX_SERIES + 50; i++) c.inc({ route: `/r${i}` });
  assert.equal(c.get({ route: "other" }), 50);
  assert.equal(c.total(), MAX_SERIES + 50);
});

test("a collector that throws does not break the scrape", async () => {
  const reg = new Registry();
  reg.gauge("ok", "ok").set(undefined, 1);
  reg.collect(() => {
    throw new Error("db closed");
  });
  const text = await reg.metricsText();
  assert.match(text, /^ok 1$/m);
  assert.match(text, /^bp_collector_errors_total 1$/m);
});
