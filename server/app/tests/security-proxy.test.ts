/**
 * T-32a (f): the POST /parties limit is per client. Behind Fly every request
 * comes from the proxy, so the client is the X-Forwarded-For hop, believed only
 * from TRUSTED_PROXY (T-27b's clientAddress); from anyone else the header is
 * ignored. Its own file: each server below sets the process-wide room deps.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPartyServer } from "../src/server.ts";
import { postJson, testConfig } from "./helpers.ts";

async function withServer(trusted: string | undefined, fn: (from: (ip: string) => Promise<number>) => Promise<void>) {
  const saved = process.env.TRUSTED_PROXY;
  if (trusted === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = trusted;
  const config = await testConfig();
  const app = createPartyServer(config, { games: null, createPerMinute: 2 });
  try {
    await app.listen();
    const base = `http://127.0.0.1:${config.port}`;
    await fn(async (ip) => (await postJson(base, "/parties", { hostName: "Ana" }, { "x-forwarded-for": ip })).status);
  } finally {
    await app.close();
    if (saved === undefined) delete process.env.TRUSTED_PROXY;
    else process.env.TRUSTED_PROXY = saved;
  }
}

test("f: two forwarded clients get separate party-creation limits behind a trusted proxy", async () => {
  // The test client connects from loopback, which plays the trusted proxy here.
  await withServer("loopback", async (from) => {
    assert.equal(await from("192.0.2.10"), 201);
    assert.equal(await from("192.0.2.10"), 201);
    assert.equal(await from("192.0.2.10"), 429, "one client's limit");
    assert.equal(await from("192.0.2.11"), 201, "another client is not limited by the first");
    assert.equal(await from("192.0.2.11"), 201);
    assert.equal(await from("192.0.2.11"), 429);
  });
});

test("f: a spoofed X-Forwarded-For from an untrusted source is ignored", async () => {
  // No trusted proxy, or one that is not this peer: the socket address is the client.
  for (const trusted of [undefined, "10.255.255.1"]) {
    await withServer(trusted, async (from) => {
      assert.equal(await from("192.0.2.20"), 201);
      assert.equal(await from("192.0.2.21"), 201);
      assert.equal(await from("192.0.2.22"), 429, `spoofed header ignored (TRUSTED_PROXY=${trusted ?? "unset"}): still one client`);
    });
  }
});
