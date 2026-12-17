import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { hostAllowed } from "../src/netproxy.ts";
import { netnsAvailable, prlimitAvailable, runSandboxed, type SandboxOptions } from "../src/sandbox.ts";

const dir = mkdtempSync(join(tmpdir(), "bp-sandbox-"));
const logFile = join(dir, "sandbox.log");
const base: SandboxOptions = { timeoutMs: 20_000, cpuSeconds: 30, memoryMb: 4096, network: { mode: "none" }, logFile };
let server: Server;
let port = 0;

before(async () => {
  server = createServer((_req, res) => res.end("hello"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
after(() => server.close());

test("runs a command and logs it", async () => {
  const r = await runSandboxed("bash", ["-c", "echo out; echo err >&2; exit 3"], base);
  assert.equal(r.code, 3);
  assert.equal(r.stdout.trim(), "out");
  assert.equal(r.stderr.trim(), "err");
  const log = readFileSync(logFile, "utf8");
  assert.match(log, /\[sandbox\] run \["bash","-c","echo out; echo err >&2; exit 3"\]/);
  assert.match(log, /exit code=3/);
});

test("kills the whole process group on timeout", async () => {
  const started = Date.now();
  const r = await runSandboxed("bash", ["-c", "sleep 30 & sleep 30; echo never"], { ...base, timeoutMs: 500 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - started < 10_000);
  assert.doesNotMatch(r.stdout, /never/);
});

test("memory cap stops a process that allocates too much", { skip: !prlimitAvailable() && "prlimit missing" }, async () => {
  const hog = "a = []\nwhile True:\n    a.append(bytearray(64 * 1024 * 1024))";
  const r = await runSandboxed("python3", ["-c", hog], { ...base, memoryMb: 256 });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /MemoryError/);
});

test("CPU cap stops a busy loop", { skip: !prlimitAvailable() && "prlimit missing" }, async () => {
  const r = await runSandboxed("python3", ["-c", "while True: pass"], { ...base, cpuSeconds: 1 });
  assert.equal(r.timedOut, false);
  assert.ok(r.signal === "SIGKILL" || r.signal === "SIGXCPU" || r.code !== 0, `signal=${r.signal} code=${r.code}`);
});

test("network none: no connections, not even to localhost", async () => {
  const curl = `curl -s -m 3 http://127.0.0.1:${port}/ || echo BLOCKED`;
  const r = await runSandboxed("bash", ["-c", curl], { ...base, network: { mode: "none" } });
  if (netnsAvailable()) {
    assert.equal(r.network, "namespace");
    assert.match(r.stdout, /BLOCKED/);
  } else {
    // GitHub's Ubuntu 24.04 runners block unprivileged user namespaces; the run is recorded as unisolated.
    assert.equal(r.network, "unisolated");
  }
});

test("network none can be made mandatory", { skip: netnsAvailable() && "netns available here" }, async () => {
  await assert.rejects(runSandboxed("true", [], { ...base, requireNetworkIsolation: true }), /isolation required/);
});

test("network allowlist: listed hosts pass, others get 403", async () => {
  const url = `http://127.0.0.1:${port}/`;
  const code = `curl -s -o /dev/null -w '%{http_code}' -m 5 ${url}`;
  const denied = await runSandboxed("bash", ["-c", code], { ...base, network: { mode: "allowlist", hosts: ["example.com"] } });
  assert.equal(denied.network, "proxy");
  assert.equal(denied.stdout.trim(), "403");
  const allowed = await runSandboxed("bash", ["-c", code], { ...base, network: { mode: "allowlist", hosts: ["127.0.0.1"] } });
  assert.equal(allowed.stdout.trim(), "200");
  assert.match(readFileSync(logFile, "utf8"), /\[proxy\] DENY GET 127\.0\.0\.1/);
});

test("allowlist matching covers subdomains only", () => {
  assert.equal(hostAllowed("api.anthropic.com", ["anthropic.com"]), true);
  assert.equal(hostAllowed("anthropic.com", ["*.anthropic.com"]), true);
  assert.equal(hostAllowed("evilanthropic.com", ["anthropic.com"]), false);
  assert.equal(hostAllowed("github.com", ["anthropic.com"]), false);
});
