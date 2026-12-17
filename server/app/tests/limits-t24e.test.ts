/**
 * T-24e: limiter gaps from the PR 65 spot-check.
 * - loopback is exempt only outside production (party game servers run
 *   party-written code on the same machine);
 * - the general guard has a per-IPv6-/48 tier next to the per-client one, so
 *   rotating /64s inside one /48 shares one budget.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PREFIX48_FACTOR, RequestGuard } from "../src/limits.ts";

const get = { method: "GET", url: "/parties/p1/game", headers: {} } as never;

test("in production, loopback requests are limited like any client", () => {
  for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    const prod = new RequestGuard({ clientAddress: () => ip, env: { NODE_ENV: "production" }, limits: { read: { perMinute: 1, burst: 2 } } });
    assert.equal(prod.check(get), undefined);
    assert.equal(prod.check(get), undefined);
    assert.equal(prod.check(get)?.status, 429, `${ip} in production`);
    // Outside production (dev, tests, e2e) loopback stays exempt.
    for (const env of [{ NODE_ENV: "development" }, { NODE_ENV: "test" }, {}]) {
      const dev = new RequestGuard({ clientAddress: () => ip, env, limits: { read: { perMinute: 1, burst: 2 } } });
      for (let i = 0; i < 5; i++) assert.equal(dev.check(get), undefined, `${ip} with ${JSON.stringify(env)}`);
    }
    // An explicit setting wins either way.
    const off = new RequestGuard({ clientAddress: () => ip, env: { NODE_ENV: "production" }, limitLoopback: false, limits: { read: { perMinute: 1, burst: 1 } } });
    for (let i = 0; i < 3; i++) assert.equal(off.check(get), undefined);
  }
});

test("the guard reads NODE_ENV from the process when not told", () => {
  const saved = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const g = new RequestGuard({ clientAddress: () => "127.0.0.1", limits: { read: { perMinute: 1, burst: 1 } } });
    g.check(get);
    assert.equal(g.check(get)?.status, 429);
  } finally {
    if (saved === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved;
  }
});

test("many addresses in one IPv6 /48 share the /48 tier", () => {
  const burst = 2;
  let ip = "";
  const g = new RequestGuard({ clientAddress: () => ip, limits: { read: { perMinute: 1, burst } } });
  // A fresh /64 for every request, all inside 2001:db8:aa::/48: each /64 is under its own limit.
  const codes: (number | undefined)[] = [];
  for (let i = 0; i < burst * PREFIX48_FACTOR + 5; i++) {
    ip = `2001:db8:aa:${i.toString(16)}::1`;
    codes.push(g.check(get)?.status);
  }
  assert.equal(codes.filter((c) => c === undefined).length, burst * PREFIX48_FACTOR, "the /48 lets 8x the per-client burst through");
  assert.ok(codes.slice(burst * PREFIX48_FACTOR).every((c) => c === 429), `then refuses: ${codes.join(",")}`);
  // Another /48 has its own budget.
  ip = "2001:db8:bb:1::1";
  assert.equal(g.check(get), undefined);
  // IPv4 has no /48 tier: many IPv4 addresses each get their own budget.
  for (let i = 1; i <= 40; i++) {
    ip = `198.51.100.${i}`;
    assert.equal(g.check(get), undefined, ip);
  }
});

test("one /64 still has its own smaller per-client limit inside the /48", () => {
  const g = new RequestGuard({ clientAddress: () => "2001:db8:cc:1::5", limits: { read: { perMinute: 1, burst: 3 } } });
  const codes = Array.from({ length: 5 }, () => g.check(get)?.status);
  assert.deepEqual(codes, [undefined, undefined, undefined, 429, 429]);
});

test("in production the image healthcheck on loopback still passes after game code drains the loopback bucket", () => {
  const g = new RequestGuard({ clientAddress: () => "127.0.0.1", env: { NODE_ENV: "production" }, limits: { read: { perMinute: 1, burst: 2 } } });
  const other = { method: "GET", url: "/parties/p1/game", headers: {} } as never;
  g.check(other);
  g.check(other);
  assert.equal(g.check(other)?.status, 429, "drained");
  assert.equal(g.check({ method: "GET", url: "/health", headers: {} } as never), undefined);
  assert.equal(g.check({ method: "GET", url: "/__healthcheck", headers: {} } as never), undefined);
  // Only the exact probe paths: anything else on loopback is still limited.
  assert.equal(g.check({ method: "GET", url: "/health?x=1", headers: {} } as never)?.status, 429);
  assert.equal(g.check({ method: "GET", url: "/Health", headers: {} } as never)?.status, 429);
});

test("the healthcheck exemption is for plain requests only: a loopback upgrade to /health is still limited", () => {
  const g = new RequestGuard({ clientAddress: () => "127.0.0.1", env: { NODE_ENV: "production" }, limits: { ws: { perMinute: 1, burst: 1 } } });
  const up = { method: "GET", url: "/health", headers: { upgrade: "websocket" } } as never;
  assert.equal(g.check(up, true), undefined);
  assert.equal(g.check(up, true)?.status, 429);
});
