import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
  await assert.rejects(runSandboxed("true", [], { ...base, requireIsolation: true }), /isolation required/);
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

test("host secrets do not reach sandboxed processes", async () => {
  process.env.ANTHROPIC_API_KEY_TEST_LEAK = "sk-ant-should-not-leak";
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "sk-ant-real-key-should-not-leak";
  try {
    const r = await runSandboxed("env", [], { ...base, env: { GODOT: "/x/godot" } });
    assert.doesNotMatch(r.stdout, /sk-ant/);
    assert.match(r.stdout, /^GODOT=\/x\/godot$/m);
    assert.match(r.stdout, /^PATH=/m);
  } finally {
    delete process.env.ANTHROPIC_API_KEY_TEST_LEAK;
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test("filesystem: writes land only in the writable dirs", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-fs-"));
  const ok = join(root, "copy");
  const outside = join(root, "outside");
  mkdirSync(ok);
  mkdirSync(outside);
  const script = [
    `echo a > ${ok}/inside.txt && echo INSIDE_OK`,
    `echo b > ${outside}/escape.txt 2>/dev/null || echo OUTSIDE_BLOCKED`,
    `echo c > $HOME/.bp-escape 2>/dev/null || echo HOME_BLOCKED`,
    `echo d > /tmp/scratch.txt && echo TMP_PRIVATE`,
  ].join("; ");
  const r = await runSandboxed("bash", ["-c", script], {
    ...base,
    filesystem: { writable: [ok], tmpDir: join(root, "tmp") },
    requireIsolation: true,
  });
  assert.equal(r.filesystem, "confined");
  assert.match(r.stdout, /INSIDE_OK/);
  assert.match(r.stdout, /OUTSIDE_BLOCKED/);
  assert.match(r.stdout, /HOME_BLOCKED/);
  assert.match(r.stdout, /TMP_PRIVATE/);
  assert.ok(existsSync(join(ok, "inside.txt")));
  assert.equal(existsSync(join(outside, "escape.txt")), false);
  assert.equal(existsSync("/tmp/scratch.txt") && readFileSync("/tmp/scratch.txt", "utf8") === "d\n", false);
  assert.ok(existsSync(join(root, "tmp/scratch.txt")), "the process's /tmp is the private tmp dir");
});

test("confined code cannot undo its confinement or reach host devices", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-undo-"));
  const ok = join(root, "copy");
  const victim = join(root, "victim");
  mkdirSync(ok);
  mkdirSync(victim);
  const script = [
    "grep CapEff /proc/self/status",
    "umount -l /tmp 2>/dev/null; mount -o remount,bind,rw / 2>/dev/null; mount -o remount,rw /tmp 2>/dev/null",
    `echo pwned > ${victim}/pwned 2>/dev/null && echo WROTE_OUTSIDE`,
    "echo probe > /proc/sys/kernel/hostname 2>/dev/null && echo HOSTNAME_CHANGED",
    "ls /dev/vda /dev/sda /dev/nvme0n1 2>/dev/null && echo HOST_DISK_VISIBLE",
    "echo 1 > /sys/fs/cgroup/bp-probe 2>/dev/null && echo SYS_WRITABLE",
    "ps -e -o pid= | wc -l",
    "echo ok > /dev/null && echo DEV_NULL_OK",
  ].join("; ");
  const r = await runSandboxed("bash", ["-c", script], {
    ...base,
    filesystem: { writable: [ok], tmpDir: join(root, "tmp") },
    requireIsolation: true,
  });
  assert.match(r.stdout, /CapEff:\s+0+\s/);
  for (const bad of ["WROTE_OUTSIDE", "HOSTNAME_CHANGED", "HOST_DISK_VISIBLE", "SYS_WRITABLE"]) assert.doesNotMatch(r.stdout, new RegExp(bad));
  assert.match(r.stdout, /DEV_NULL_OK/);
  assert.equal(existsSync(join(victim, "pwned")), false);
  const procs = Number(r.stdout.trim().split("\n").filter((l) => /^\s*\d+\s*$/.test(l)).pop());
  assert.ok(procs < 10, `host processes hidden (saw ${procs})`);
});

test("a timed-out process that left its process group is still killed", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  const marker = join(dir, `survivor-${Date.now()}`);
  const r = await runSandboxed("bash", ["-c", `setsid bash -c 'sleep 3; touch ${marker}' & sleep 30`], {
    ...base,
    timeoutMs: 500,
    network: { mode: "none" },
    filesystem: { writable: [dir], tmpDir: join(dir, "t2") },
    requireIsolation: true,
  });
  assert.equal(r.timedOut, true);
  await new Promise((res) => setTimeout(res, 4000));
  assert.equal(existsSync(marker), false, "setsid child died with the pid namespace");
});

test("nothing outlives a timeout even without network or filesystem policy", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  const marker = join(dir, `survivor-open-${Date.now()}`);
  const r = await runSandboxed("bash", ["-c", `setsid bash -c 'sleep 3; touch ${marker}' & sleep 30`], {
    ...base,
    timeoutMs: 500,
    network: { mode: "open" },
  });
  assert.equal(r.timedOut, true);
  await new Promise((res) => setTimeout(res, 4000));
  assert.equal(existsSync(marker), false);
});

test("host Unix sockets are unreachable from confined code", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  const { createServer: netServer } = await import("node:net");
  // Outside /tmp on purpose: the private /tmp would hide a socket there anyway.
  const root = mkdtempSync(join(existsSync("/var/tmp") ? "/var/tmp" : tmpdir(), "bp-sock-"));
  const sockDir = join(root, "host-only");
  mkdirSync(sockDir);
  const sock = join(sockDir, "host.sock");
  const srv = netServer((c) => c.end("HOST_SOCKET_REACHED\n"));
  await new Promise<void>((r) => srv.listen(sock, r));
  try {
    const py = `import socket\ns=socket.socket(socket.AF_UNIX)\ntry:\n  s.connect(${JSON.stringify(sock)}); print(s.recv(64).decode())\nexcept Exception as e:\n  print("BLOCKED", type(e).__name__)`;
    const r = await runSandboxed("python3", ["-c", py], {
      ...base,
      filesystem: { writable: [join(root, "copy")], tmpDir: join(root, "tmp") },
      requireIsolation: true,
    });
    assert.doesNotMatch(r.stdout, /HOST_SOCKET_REACHED/);
    assert.match(r.stdout, /BLOCKED/);
  } finally {
    srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a /tmp copy stays visible when the out dir (and the private tmp) live outside /tmp", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  // The harness layout: worker copy under /tmp, gate output in the repo's build/ folder,
  // private tmp inside the output. Binding the output after the copy used to hide the copy.
  const copyRoot = mkdtempSync(join(tmpdir(), "bp-order-"));
  const copy = join(copyRoot, "game");
  mkdirSync(copy);
  writeFileSync(join(copy, "project.godot"), "; test\n");
  const out = mkdtempSync(join(buildDir(), "bp-order-out-"));
  try {
    const r = await runSandboxed("bash", ["-c", `cat ${copy}/project.godot && echo x > ${copy}/w && echo y > ${out}/w && echo BOTH_WRITABLE`], {
      ...base,
      filesystem: { writable: [copy, out], tmpDir: join(out, "tmp") },
      requireIsolation: true,
    });
    assert.match(r.stdout, /; test/, r.stderr.split("\n").filter((l) => !l.startsWith("find:")).join("\n"));
    assert.match(r.stdout, /BOTH_WRITABLE/);
    assert.ok(existsSync(join(copy, "w")));
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(copyRoot, { recursive: true, force: true });
  }
});

test("a writable path with a newline is refused, never split into two binds", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, async () => {
  // Outside /tmp, so a split would bind the second half for real (the case that failed open).
  const root = mkdtempSync(join(buildDir(), "bp-nl-"));
  const victim = join(root, "victim");
  mkdirSync(victim);
  mkdirSync(join(root, "a"));
  try {
    const r = await runSandboxed("bash", ["-c", `echo pwned > ${victim}/f && echo WROTE`], {
      ...base,
      filesystem: { writable: [`${join(root, "a")}\n${victim}`], tmpDir: join(root, "tmp") },
      requireIsolation: true,
    });
    assert.doesNotMatch(r.stdout, /WROTE/);
    assert.equal(existsSync(join(victim, "f")), false);
    assert.equal(r.code, 70);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A folder outside /tmp for sandbox layouts that need one: the repo's build/. */
function buildDir(): string {
  const d = fileURLToPath(new URL("../../../build/", import.meta.url));
  mkdirSync(d, { recursive: true });
  return d;
}

test("confinement works when /etc/fstab names the root by UUID (GitHub runners)", { skip: !netnsAvailable() && "no unprivileged namespaces here" }, () => {
  // mount(8) used to look "/" up in fstab on remount and fail: "can't find UUID=...".
  const dir = mkdtempSync(join(tmpdir(), "bp-fstab-"));
  const fstab = join(dir, "fstab");
  writeFileSync(fstab, "UUID=00000000-dead-beef-0000-000000000000 / ext4 defaults 0 1\n");
  const priv = join(dir, "priv");
  mkdirSync(priv);
  const confine = fileURLToPath(new URL("../src/confine.sh", import.meta.url));
  const r = spawnSync("unshare", ["-rm", "--", "sh", "-c",
    `mount --bind "${fstab}" /etc/fstab && unshare -rmpf --mount-proc -- bash "${confine}" "${priv}" -- sh -c 'touch /etc/bp-x 2>/dev/null || echo RO_OK'`],
  { encoding: "utf8", timeout: 90_000 });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr.split("\n").filter((l) => l.startsWith("confine.sh")).join("\n"));
  assert.match(r.stdout, /RO_OK/);
});

test("prlimit missing: refused when isolation is required", async () => {
  const saved = process.env.PATH;
  process.env.PATH = "/nonexistent-bp";
  try {
    await assert.rejects(runSandboxed("true", [], { ...base, network: { mode: "open" }, requireIsolation: true }), /prlimit/);
  } finally {
    process.env.PATH = saved;
  }
});

test("filesystem policy without namespaces: refused when required", { skip: netnsAvailable() && "namespaces available here" }, async () => {
  await assert.rejects(
    runSandboxed("true", [], { ...base, filesystem: { writable: [dir], tmpDir: join(dir, "t") }, requireIsolation: true }),
    /isolation required/,
  );
});

test("allowlist matching covers subdomains only", () => {
  assert.equal(hostAllowed("api.anthropic.com", ["anthropic.com"]), true);
  assert.equal(hostAllowed("anthropic.com", ["*.anthropic.com"]), true);
  assert.equal(hostAllowed("evilanthropic.com", ["anthropic.com"]), false);
  assert.equal(hostAllowed("github.com", ["anthropic.com"]), false);
});
