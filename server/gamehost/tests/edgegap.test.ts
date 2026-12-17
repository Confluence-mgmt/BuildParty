/** T-22: the Edgegap adapter against a mocked HTTP layer, and the env switch. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { createGameManagerFromEnv, EdgegapGameHost, GameManager, edgegapVersionName, type FetchLike } from "../src/index.ts";
import { until } from "./helpers.ts";

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}

/** A fake Edgegap API: answers from a script and records every call. */
function mockApi(script: { deploy?: { status: number; body: unknown }; statuses?: unknown[]; stop?: number }) {
  const calls: Call[] = [];
  let polls = 0;
  const fetch: FetchLike = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    let status = 200;
    let body: unknown = {};
    if (method === "POST" && url.endsWith("/v2/deployments")) ({ status, body } = script.deploy ?? { status: 202, body: { request_id: "req123" } });
    else if (method === "GET" && url.includes("/v1/status/")) {
      const list = script.statuses ?? [];
      body = list[Math.min(polls++, list.length - 1)] ?? {};
    } else if (method === "DELETE" && url.includes("/v1/stop/")) status = script.stop ?? 202;
    else status = 404;
    return { status, ok: status >= 200 && status < 300, json: async () => body, text: async () => JSON.stringify(body) };
  };
  return { fetch, calls };
}

const READY = {
  running: true,
  current_status: "Status.READY",
  fqdn: "abc123.pr.edgegap.net",
  ports: { gameport: { internal: 9080, external: 31555, protocol: "WS", tls_upgrade: true, link: "abc123.pr.edgegap.net:31555" } },
};

describe("edgegap adapter (mocked API)", () => {
  test("start deploys the party's version, waits for ready, and hands out a wss:// URL", async () => {
    const api = mockApi({ statuses: [{ running: false, current_status: "Status.DEPLOYING" }, READY] });
    const host = new EdgegapGameHost({ token: "tok", app: "buildparty-worlds", fetch: api.fetch, pollMs: 10 });
    const seen: string[] = [];
    host.onChange((i) => seen.push(i.status));
    const { url, token } = await host.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main", playerIps: ["203.0.113.7"] });
    assert.equal(url, "", "no URL until Edgegap says ready");
    await until("running", () => host.status("p1")?.status === "running");
    assert.equal(host.status("p1")?.url, "wss://abc123.pr.edgegap.net:31555");
    assert.equal(host.status("p1")?.host, "edgegap");
    assert.deepEqual(seen.filter((s, i) => s !== seen[i - 1]), ["starting", "running"]);

    const post = api.calls[0]!;
    assert.equal(post.method, "POST");
    assert.equal(post.url, "https://api.edgegap.com/v2/deployments");
    assert.equal(post.headers.authorization, "token tok");
    const body = post.body as Record<string, unknown>;
    assert.equal(body.application, "buildparty-worlds");
    assert.equal(body.version, "mp-smoke-main");
    assert.deepEqual(body.users, [{ user_type: "ip_address", user_data: { ip_address: "203.0.113.7" } }]);
    assert.deepEqual((body.environment_variables as unknown[])[0], { key: "BP_GAME_TOKEN", value: token, is_hidden: true });
    assert.ok((body.tags as string[]).includes("party-p1"));
    assert.ok(api.calls.some((c) => c.url === "https://api.edgegap.com/v1/status/req123"));

    await host.stop("p1");
    assert.equal(host.status("p1")?.status, "stopped");
    const del = api.calls.at(-1)!;
    assert.equal(del.method, "DELETE");
    assert.equal(del.url, "https://api.edgegap.com/v1/stop/req123");
  });

  test("without player IPs it places the server by the fallback location", async () => {
    const api = mockApi({ statuses: [READY] });
    const host = new EdgegapGameHost({ token: "tok", app: "a", fetch: api.fetch, pollMs: 10, fallbackLocation: "48.85,2.35" });
    await host.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    assert.deepEqual((api.calls[0]!.body as { users: unknown }).users, [{ user_type: "geo_coordinates", user_data: { latitude: 48.85, longitude: 2.35 } }]);
    await host.close();
  });

  test("a refused deployment (422) is crashed with Edgegap's message", async () => {
    const api = mockApi({ deploy: { status: 422, body: { request_id: "r", message: "no capacity" } } });
    const host = new EdgegapGameHost({ token: "tok", app: "a", fetch: api.fetch });
    await assert.rejects(host.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" }), /422: no capacity/);
    assert.equal(host.status("p1")?.status, "crashed");
  });

  test("a deployment that errors is crashed with the error detail", async () => {
    const api = mockApi({ statuses: [{ running: false, error: true, error_detail: "image pull failed" }] });
    const host = new EdgegapGameHost({ token: "tok", app: "a", fetch: api.fetch, pollMs: 10 });
    await host.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => host.status("p1")?.status === "crashed");
    assert.match(host.status("p1")?.error ?? "", /image pull failed/);
    assert.ok(host.logs("p1").some((l) => /image pull failed/.test(l.line)));
  });

  test("a deployment that never gets ready is stopped and crashed", async () => {
    const api = mockApi({ statuses: [{ running: false }] });
    const host = new EdgegapGameHost({ token: "tok", app: "a", fetch: api.fetch, pollMs: 10, readyTimeoutMs: 100 });
    await host.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => host.status("p1")?.status === "crashed");
    assert.ok(api.calls.some((c) => c.method === "DELETE"));
  });

  test("no idle stop for Edgegap worlds (players connect there, not through the proxy)", async () => {
    const api = mockApi({ statuses: [READY] });
    const host = new EdgegapGameHost({ token: "tok", app: "a", fetch: api.fetch, pollMs: 10 });
    const manager = new GameManager(host, { idleMs: 50 });
    await manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => manager.view("p1")?.status === "running");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(manager.view("p1")?.status, "running");
    await manager.close();
  });

  test("version names keep only safe characters", () => {
    assert.equal(edgegapVersionName("mp-smoke", "abc/def 1"), "mp-smoke-abc-def-1");
  });
});

describe("createGameManagerFromEnv", () => {
  test("no EDGEGAP_TOKEN: edgegap is skipped and the local host is used", async () => {
    const r = createGameManagerFromEnv({ BP_GAME_HOST: "edgegap", BP_GAME_PORTS: "9300-9301" }, { print: false });
    assert.equal(r.manager?.kind, "local");
    assert.match(r.summary, /edgegap skipped: no EDGEGAP_TOKEN/);
    await r.manager?.close();
    const auto = createGameManagerFromEnv({}, { print: false });
    assert.equal(auto.manager?.kind, "local");
    await auto.manager?.close();
  });

  test("with EDGEGAP_TOKEN the edgegap host is used; off turns game servers off", async () => {
    const r = createGameManagerFromEnv({ EDGEGAP_TOKEN: "t", EDGEGAP_APP: "worlds" }, { print: false });
    assert.equal(r.manager?.kind, "edgegap");
    assert.match(r.summary, /Edgegap \(app worlds\)/);
    await r.manager?.close();
    assert.equal(createGameManagerFromEnv({ BP_GAME_HOST: "off" }).manager, undefined);
    assert.equal(createGameManagerFromEnv({ BP_GAME_HOST: "local", EDGEGAP_TOKEN: "t" }, { print: false }).manager?.kind, "local");
    assert.throws(() => createGameManagerFromEnv({ BP_GAME_HOST: "mars" }), /BP_GAME_HOST/);
    assert.throws(() => createGameManagerFromEnv({ BP_GAME_PORTS: "80-90" }, { print: false }), /out of range/);
  });
});

test("bin/edgegap-push.sh skips cleanly without EDGEGAP_TOKEN", () => {
  const script = fileURLToPath(new URL("../bin/edgegap-push.sh", import.meta.url));
  const env = { ...process.env };
  delete env.EDGEGAP_TOKEN;
  const r = spawnSync(script, ["mp-smoke"], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /skipped, no EDGEGAP_TOKEN/);
});
