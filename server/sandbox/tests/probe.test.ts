/** T-47b: the user-namespace probe says why it failed, and one busy-machine failure is retried. No Godot needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { probeUserns } from "../src/run.ts";

test("a failed probe returns the jail's own error text, so a refusal can say why", () => {
  const r = probeUserns(() => ({ status: 70, stderr: "jail.sh: tmpfs root\n" }), 1);
  assert.equal(r.ok, false);
  assert.match(r.detail, /probe exited 70: jail\.sh: tmpfs root/);
  assert.match(r.detail, /TMPDIR /);
});

test("a probe that cannot start unshare says so", () => {
  const r = probeUserns(() => ({ status: null, error: new Error("spawnSync unshare ENOENT") }), 1);
  assert.match(r.detail, /could not start unshare: spawnSync unshare ENOENT/);
});

test("one failed attempt is retried before giving up", () => {
  let n = 0;
  const r = probeUserns(() => ({ status: n++ === 0 ? 1 : 0, stderr: "" }), 2);
  assert.equal(r.ok, true);
  assert.equal(n, 2);
});

test("a silent failure is called out as having no output", () => {
  const r = probeUserns(() => ({ status: 1, stderr: "" }), 1);
  assert.match(r.detail, /probe exited 1 with no output/);
});

// T-47b: live run 2's real cause (run 50427840210 printed it): the jail's read-only
// remount of / looked "/" up in the host's /etc/fstab ("UUID=... /" on GitHub's
// runners) and failed with "can't find UUID". Reproduced here with a fake fstab
// bound over /etc in a throwaway mount namespace.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LIMITS, jailArgv, jailEnv, type JailPlan } from "../src/core.ts";

const nsOk = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "true"]).status === 0;

test("the jail starts on a machine whose fstab names / by UUID", { skip: nsOk ? false : "no user namespaces here" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-fstab-"));
  // A stand-in /etc holding only the fstab (a bind over the file alone would be a locked submount the jail can't rebind).
  const etc = join(dir, "etc");
  mkdirSync(etc);
  const fstab = join(etc, "fstab");
  writeFileSync(fstab, "UUID=fb1368d1-1ef7-4756-a6e1-71d2301462ee / ext4 defaults 0 1\n");
  const root = mkdtempSync(join(tmpdir(), "bp-jail-probe-"));
  const plan: JailPlan = { kind: "import", cmd: "/bin/true", args: [], cwd: "/tmp", binds: [], noNetwork: true, limits: DEFAULT_LIMITS.import };
  const argv = jailArgv(plan, { root, cred: "-", userns: true });
  const q = (a: string) => `'${a.replace(/'/g, "'\\''")}'`;
  const script = `mount --bind ${q(etc)} /etc && exec ${argv.map(q).join(" ")}`;
  const r = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "bash", "-c", script], { encoding: "utf8", env: jailEnv({}), timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
});
