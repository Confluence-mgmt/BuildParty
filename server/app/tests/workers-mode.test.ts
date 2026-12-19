/**
 * T-47 workers mode (BP_WORKERS): the selection matrix, what a real worker
 * child inherits (no app secrets), where copies and failure memory live, the
 * worker's refusal where isolation is missing, and the plain-words record.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { contractsOn, plainChanges, realTaskText } from "../src/realtask.ts";
import { partyAttemptsDir, runChild, underRoots, workerEnv, workersMode } from "../src/workers.ts";

test("workers mode matrix: real only with a key and (production or BP_WORKERS=real); no key there is paused; else dry", () => {
  const key = { ANTHROPIC_API_KEY: "sk-test" };
  const rows: [NodeJS.ProcessEnv, string][] = [
    [{}, "dry"],
    [{ ...key }, "dry"], // a dev laptop with a key stays $0 unless asked
    [{ NODE_ENV: "production", ...key }, "real"],
    [{ BP_WORKERS: "real", ...key }, "real"],
    [{ BP_WORKERS: "REAL", ...key }, "real"],
    [{ NODE_ENV: "production" }, "paused"],
    [{ BP_WORKERS: "real" }, "paused"],
    [{ BP_WORKERS: "dry", NODE_ENV: "production", ...key }, "dry"], // an explicit dry wins, even in production
    [{ BP_WORKERS: "dry", NODE_ENV: "production" }, "dry"],
    [{ NODE_ENV: "test", ...key }, "dry"],
  ];
  for (const [env, want] of rows) {
    const m = workersMode(env);
    assert.equal(m.paused ? "paused" : m.mode, want, JSON.stringify(env));
    assert.ok(m.reason.length > 10, "the reason is logged at boot and shown on the health page");
  }
  assert.throws(() => workersMode({ BP_WORKERS: "fast" }), /BP_WORKERS must be real or dry/);
});

test("a real worker child gets its model key and settings, never the app's secrets", () => {
  const env = workerEnv({
    PATH: "/usr/bin", HOME: "/home/app", NODE_ENV: "production", GODOT: "/opt/godot/godot", HTTPS_PROXY: "http://proxy:3128",
    ANTHROPIC_API_KEY: "sk-worker", BP_SANDBOX_SOCKET: "/run/bp.sock", BP_REVIEWER: "code-first", BP_CONTRACTS: "0",
    CLOUDFLARE_API_TOKEN: "cf", CLOUDFLARE_ACCOUNT_ID: "acc", R2_SECRET_ACCESS_KEY: "r2", SESSION_SECRET: "s", ADMIN_ACCOUNT_IDS: "a1",
    BP_WORLD_KEY: "world-key", BP_TICKET_SECRET: "t", SENTRY_DSN: "https://x", DATABASE_PATH: "/data/party.sqlite", GITHUB_TOKEN: "gh",
    LD_PRELOAD: "/tmp/evil.so", BASH_ENV: "/tmp/evil.sh", NODE_OPTIONS: "--require /tmp/evil.js", BP_FROM_PARTY_CONTENT: "x",
  });
  assert.deepEqual(Object.keys(env).sort(), ["ANTHROPIC_API_KEY", "BP_CONTRACTS", "BP_REVIEWER", "BP_SANDBOX_SOCKET", "BP_WORKERS", "GODOT", "HOME", "HTTPS_PROXY", "NODE_ENV", "PATH"]);
  assert.equal(env.BP_WORKERS, "real");
});

test("failure memory: one folder per party, never shared, and no party id can climb out", () => {
  const a = partyAttemptsDir("/data/attempts", "p_ana");
  const b = partyAttemptsDir("/data/attempts", "p_gus");
  assert.equal(a, "/data/attempts/p_ana");
  assert.notEqual(a, b);
  assert.equal(partyAttemptsDir("/data/attempts", "p_ana"), a, "the same party's next sprint gets the same folder");
  for (const bad of ["../p_gus", "p/../../etc", "", "a b"]) assert.throws(() => partyAttemptsDir("/data/attempts", bad), /bad party id/);
});

test("worker copies only under the sandbox supervisor's roots (/tmp, /data)", () => {
  assert.equal(underRoots("/tmp/bp-workers/p1"), true);
  assert.equal(underRoots("/data/bp-workers/p1"), true);
  assert.equal(underRoots("/app/build/harness"), false);
  assert.equal(underRoots("/tmpx/evil"), false);
  assert.equal(underRoots("/tmp/../etc"), false);
});

test("the real worker child refuses (exit 3) where worker tool processes can't be isolated", { timeout: 60_000 }, () => {
  const r = spawnSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "../src/worker-main.ts")], {
    cwd: join(import.meta.dirname, ".."),
    input: JSON.stringify({ call: { gameDir: "/tmp/nowhere", task: "x", acceptance: ["y"], out: "/tmp/x", taskId: "P-01", laneId: "l" }, workRoot: "/tmp/w", attemptsDir: "/tmp/a" }),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, BP_SANDBOX: "off", ANTHROPIC_API_KEY: "sk-test" },
    encoding: "utf8",
  });
  assert.equal(r.status, 3, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, "error");
  assert.match(out.error, /real workers refused: worker tool processes cannot be isolated here/);
});

test("a hung worker child is killed with its whole process group at the wall-clock limit", { timeout: 30_000 }, async () => {
  // The child forks a grandchild that would outlive it; both must be gone after the kill.
  const script = `const { spawn } = require("node:child_process"); const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.error("grandchild " + g.pid); setInterval(() => {}, 1000);`;
  const lines: string[] = [];
  const t0 = Date.now();
  const out = await runChild(process.execPath, ["-e", script], { cwd: import.meta.dirname, env: { PATH: process.env.PATH }, input: "{}", wallMs: 1500, log: (l) => lines.push(l) });
  assert.equal(out.status, "error");
  assert.match(out.error ?? "", /the worker ran out of time/);
  assert.ok(Date.now() - t0 < 10_000);
  const pid = Number(lines.find((l) => l.startsWith("grandchild "))?.split(" ")[1]);
  assert.ok(pid > 0, lines.join("\n"));
  await new Promise((r) => setTimeout(r, 300));
  // Gone, or a zombie waiting to be reaped (a container's PID 1 may not reap at once).
  const state = (() => {
    try {
      return readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.[0];
    } catch {
      return "gone";
    }
  })();
  assert.ok(state === "gone" || state === "Z", `the grandchild is killed with the group (state ${state})`);
});

test("a worker child's JSON outcome is returned as is", async () => {
  const out = await runChild(process.execPath, ["-e", `process.stdin.resume(); process.stdin.on("end", () => console.log(JSON.stringify({ status: "passed" })))`], { cwd: import.meta.dirname, env: { PATH: process.env.PATH }, input: "{}", wallMs: 10_000 });
  assert.equal(out.status, "passed");
});

test("the worker writes its demo first on mechanic tasks", () => {
  assert.match(realTaskText({ task: "Double jump", taskId: "P-02", mechanic: true }), /Write the input demo \.buildparty\/demos\/P-02\.json FIRST, before any code/);
  assert.equal(realTaskText({ task: "Make the sky purple", taskId: "P-03", mechanic: false }), "Make the sky purple");
  assert.match(realTaskText({ task: "Slower critters", taskId: "t-1" }), /^Slower critters\n\nIf this task adds or changes a mechanic: Write the input demo/);
});

test("the Board's changes are the worker's summary in plain sentences: no code, no paths", () => {
  const c = plainChanges("I made the jump higher. Changed `JUMP_VELOCITY` in scripts/player.gd from -560 to -700.\n\n```gdscript\nconst JUMP := -700.0\n```\nThe player now clears the tall wall.");
  assert.ok(c.length >= 2, JSON.stringify(c));
  assert.ok(c.every((l) => !/`|\.gd\b|const /.test(l) && l.length <= 140), JSON.stringify(c));
  assert.ok(c.some((l) => /clears the tall wall/.test(l)));
});

test("T-95: plan contracts on the party path are ON unless BP_CONTRACTS=0", () => {
  assert.equal(contractsOn({}), true, "on by default since the held-out blind score met the bar");
  assert.equal(contractsOn({ BP_CONTRACTS: "1" }), true);
  assert.equal(contractsOn({ BP_CONTRACTS: "0" }), false);
  assert.equal(contractsOn({ BP_CONTRACTS: " 0 " }), false);
  const src = readFileSync(join(import.meta.dirname, "../src/realtask.ts"), "utf8");
  assert.match(src, /if \(contractsOn\(env\)\) deps\.contracts = engineContracts\(engine, checks\)/, "the writer is only wired behind the flag");
  assert.match(src, /contractTask: c\.task/, "the writer reads the player's words");
});
