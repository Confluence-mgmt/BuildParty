/**
 * T-26e: where worker tool processes cannot be isolated, real workers refuse
 * to start and say why; fake (dry) runs still work. BP_SANDBOX=off stands in
 * for a machine without namespaces.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { workerIsolation } from "../src/sandbox.ts";
import { scratchGame } from "./helpers.ts";

const BIN = join(import.meta.dirname, "../bin/harness.mjs");
const run = (args: string[], env: Record<string, string | undefined>) =>
  spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, BP_SANDBOX_SOCKET: "", ...env }, timeout: 60_000 });

test("no isolation: real workers refuse to start and say why", () => {
  const g = scratchGame();
  for (const env of [
    { BP_SANDBOX: "off", BP_WORKERS: "real", ANTHROPIC_API_KEY: "sk-test" },
    // --allow-unisolated is for a dev laptop, never for real workers or production.
    { BP_SANDBOX: "off", BP_WORKERS: "real", ANTHROPIC_API_KEY: "sk-test", ALLOW: "1" },
    { BP_SANDBOX: "off", NODE_ENV: "production", ANTHROPIC_API_KEY: "sk-test", ALLOW: "1" },
    { BP_SANDBOX: "off", ANTHROPIC_API_KEY: "sk-test" },
  ]) {
    const args = ["run", "--game", g.game, "--task", "make the sprite red", "--out", g.out, ...(env.ALLOW ? ["--allow-unisolated"] : [])];
    const r = run(args, env);
    assert.equal(r.status, 3, `${JSON.stringify(env)}: ${r.stderr}`);
    assert.match(r.stderr, /worker tool processes cannot be isolated/, r.stderr);
    assert.match(r.stderr, /BP_SANDBOX=off/, "says why");
    assert.equal(r.stdout, "", "nothing ran");
  }
});

test("no isolation: a fake (dry) run still works", () => {
  const g = scratchGame();
  const r = run(["run", "--game", g.game, "--task", "make the sprite red", "--fake", "--out", g.out], { BP_SANDBOX: "off", BP_WORKERS: "real" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, "passed");
});

test("workerIsolation() reports the reason and the mode", () => {
  const off = workerIsolation({ BP_SANDBOX: "off" });
  assert.equal(off.ok, false);
  assert.match(off.why ?? "", /BP_SANDBOX=off/);
  const here = workerIsolation({ ...process.env, BP_SANDBOX: undefined });
  assert.ok(["userns", "uid", "off"].includes(here.mode));
  assert.equal(here.ok, here.mode !== "off");
});

// T-26g (spot-check M1): the gates and e2e CLIs pass --allow-unisolated straight to the checks
// (requireIsolation false). runSandboxed itself refuses then, whenever real workers are asked for.
test("no isolation: runSandboxed refuses a confined run for real workers even without requireIsolation", () => {
  const g = scratchGame();
  const script = `
    import { runSandboxed } from ${JSON.stringify(join(import.meta.dirname, "../src/sandbox.ts"))};
    const opts = { network: { mode: "none" }, logFile: ${JSON.stringify(join(g.out, "sandbox.log"))}, timeoutMs: 10000, cpuSeconds: 10, memoryMb: 256, requireIsolation: false,
      filesystem: { writable: [${JSON.stringify(g.out)}], tmpDir: ${JSON.stringify(join(g.out, "tmp"))} } };
    try { const r = await runSandboxed("/bin/true", [], opts); console.log("RAN", r.filesystem); }
    catch (e) { console.log("REFUSED", e.message); }`;
  const go = (env: Record<string, string | undefined>) =>
    spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { encoding: "utf8", cwd: join(import.meta.dirname, ".."), env: { ...process.env, BP_SANDBOX_SOCKET: "", BP_WORKERS: undefined, NODE_ENV: undefined, ...env }, timeout: 60_000 });
  for (const env of [{ BP_SANDBOX: "off", BP_WORKERS: "real" }, { BP_SANDBOX: "off", NODE_ENV: "production" }]) {
    const r = go(env);
    assert.match(r.stdout, /^REFUSED .*real workers need isolation/m, `${JSON.stringify(env)}: ${r.stdout}${r.stderr}`);
  }
  // A dev machine without real workers may still fall back (with a warning), as before.
  const dev = go({ BP_SANDBOX: "off" });
  assert.match(dev.stdout, /^RAN /m, dev.stdout + dev.stderr);
});
