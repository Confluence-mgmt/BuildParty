/**
 * T-44: `deploy/ops preflight` prints a PASS/FAIL/SKIP list of what a hosted
 * server needs and exits 1 on any FAIL (with --strict, on any SKIP too).
 * Here against the real party server with the real observability mount.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { preflight, formatReport, type Check } from "../src/preflight.ts";
import { createPartyServer } from "../src/server.ts";
import { freePort, testConfig } from "./helpers.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

async function server() {
  const config = await testConfig({ port: await freePort() });
  const app = createPartyServer(config);
  const port = await app.listen();
  return { app, base: `http://127.0.0.1:${port}`, dataDir: dirname(config.databasePath) };
}

const byId = (checks: Check[], id: string) => {
  const c = checks.find((x) => x.id === id);
  assert.ok(c, `no check ${id} in ${checks.map((x) => x.id).join(", ")}`);
  return c;
};

test("a keyless local stack passes, skipping only the items that need keys", async () => {
  const { app, base, dataDir } = await server();
  try {
    const env = { PUBLIC_URL: "http://localhost:2567", DATABASE_PATH: join(dataDir, "party.sqlite"), BACKUP_EVERY_MINUTES: "15" };
    // An object the app already wrote survives the probe.
    mkdirSync(join(dataDir, "objects", "preflight"), { recursive: true });
    writeFileSync(join(dataDir, "objects", "preflight", "app-object"), "keep");
    writeFileSync(join(dataDir, "objects", "build"), "keep");
    const r = await preflight({ env, base, root });
    const failed = r.checks.filter((c) => c.status === "fail");
    assert.deepEqual(failed, [], formatReport(r));
    assert.equal(r.ok, true);
    for (const id of ["public-url", "trusted-proxy", "data-dir", "backups", "object-store", "legal-pages", "metrics-protected", "health"]) {
      assert.equal(byId(r.checks, id).status, "pass", formatReport(r));
    }
    // The items that need Mike's keys skip, and say which key.
    for (const [id, key] of [["admin", "ADMIN_ACCOUNT_IDS"], ["anthropic-key", "ANTHROPIC_API_KEY"], ["offsite-backups", "R2_"]] as const) {
      const c = byId(r.checks, id);
      assert.equal(c.status, "skip", formatReport(r));
      assert.match(c.detail, new RegExp(key));
    }
    assert.equal(readFileSync(join(dataDir, "objects", "preflight", "app-object"), "utf8"), "keep");
    assert.equal(readFileSync(join(dataDir, "objects", "build"), "utf8"), "keep");
    // On a fresh volume the probe leaves no folders behind.
    const fresh = mkdtempSync(join(tmpdir(), "bp-preflight-fresh-"));
    await preflight({ env: { ...env, DATABASE_PATH: join(fresh, "party.sqlite") }, base, root });
    assert.equal(existsSync(join(fresh, "objects")), false);
    // --strict: a skip fails the run (the "go hosted" bar).
    assert.equal((await preflight({ env, base, root, strict: true })).ok, false);
    assert.match(formatReport(r), /^PASS {2}public-url/m);
    assert.match(formatReport(r), /^SKIP {2}admin/m);
  } finally {
    await app.close();
  }
});

test("hosted settings are checked: https PUBLIC_URL needs TRUSTED_PROXY; backups off fails", async () => {
  const { app, base, dataDir } = await server();
  try {
    const env = { PUBLIC_URL: "https://buildparty.fly.dev", DATABASE_PATH: join(dataDir, "party.sqlite"), BACKUP_EVERY_MINUTES: "0", ADMIN_ACCOUNT_IDS: "acc_1" };
    const r = await preflight({ env, base, root });
    assert.equal(r.ok, false);
    assert.equal(byId(r.checks, "trusted-proxy").status, "fail");
    assert.equal(byId(r.checks, "backups").status, "fail");
    assert.equal(byId(r.checks, "admin").status, "pass");
    const bad = await preflight({ env: { ...env, PUBLIC_URL: "https://x.example/path", TRUSTED_PROXY: "private", BACKUP_EVERY_MINUTES: "15" }, base, root });
    assert.equal(byId(bad.checks, "public-url").status, "fail");
    assert.equal(byId(bad.checks, "trusted-proxy").status, "pass");
  } finally {
    await app.close();
  }
});

test("an open /metrics, a dead server and missing legal pages fail", async () => {
  const open = (await import("node:http")).createServer((req, res) => {
    if (req.url === "/health") return void res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
    if (req.url === "/metrics") return void res.writeHead(200).end("# metrics");
    res.writeHead(200, { "content-type": "text/html" }).end("<html></html>");
  });
  await new Promise<void>((r) => open.listen(0, "127.0.0.1", r));
  const port = (open.address() as { port: number }).port;
  try {
    const dataDir = mkdtempSync(join(tmpdir(), "bp-preflight-"));
    const env = { PUBLIC_URL: "http://localhost:2567", DATABASE_PATH: join(dataDir, "party.sqlite") };
    const r = await preflight({ env, base: `http://127.0.0.1:${port}`, root: dataDir });
    assert.equal(byId(r.checks, "metrics-protected").status, "fail");
    assert.equal(byId(r.checks, "legal-pages").status, "fail");
    assert.equal(byId(r.checks, "health").status, "pass");
  } finally {
    open.close();
  }
  const dead = await preflight({ env: { PUBLIC_URL: "http://localhost:1" }, base: "http://127.0.0.1:1", root, timeoutMs: 1000 });
  assert.equal(byId(dead.checks, "health").status, "fail");
});

test("deploy/ops preflight is the command line: list on stdout, exit 1 on a FAIL", async () => {
  const child = spawn(join(root, "deploy/ops"), ["preflight", "--base", "http://127.0.0.1:1"], {
    env: { ...process.env, PUBLIC_URL: "http://localhost:1", BP_PREFLIGHT_TIMEOUT_MS: "1000" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const code = await new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  assert.equal(code, 1, out);
  assert.match(out, /^FAIL {2}health/m);
  assert.match(out, /preflight: \d+ pass, [1-9]\d* fail, \d+ skip/);
  const help = spawn(join(root, "deploy/ops"), ["nope"], { stdio: ["ignore", "pipe", "pipe"] });
  const helpCode = await new Promise<number | null>((r) => help.on("exit", (c) => r(c)));
  assert.equal(helpCode, 2);
});
