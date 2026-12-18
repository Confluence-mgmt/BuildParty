/**
 * T-26g (decision 0026g, spot-check 87/88 H1): the run's env never reaches
 * the steps that build the jail as root. `unshare` and jail.sh start with
 * the fixed PATH only; the run's variables travel as BP_RUNENV_<name> and
 * jail.sh applies them after the uid drop. Names that make a shell or the
 * loader run code are refused outright. No Godot needed.
 *
 * Probe P1 (userns mode, CI and dev) runs here when user namespaces work.
 * Probe P2 (the root supervisor, uid mode) runs when BP_SANDBOX_SOCKET names
 * a live supervisor: the image's deploy/isolation-check.sh, with GODOT set.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkRunEnv, DEFAULT_LIMITS, egressRule, JAIL_PATH, jailArgv, jailEnv, RUNENV_PREFIX, type JailPlan } from "../src/core.ts";
import { runGodot, sandboxMode, type GodotProcess } from "../src/run.ts";

// Not under /tmp: every run gets a private /tmp, so a marker there would prove nothing.
// BP_PROBE_DATA_ROOT: somewhere the test user may write (the image: /data; /app is root's).
const root = realpathSync(mkdtempSync(join(process.env.BP_PROBE_DATA_ROOT ?? fileURLToPath(new URL("..", import.meta.url)), ".env-test-")));
after(() => rmSync(root, { recursive: true, force: true }));
const dir = (n: string) => {
  const d = join(root, n);
  mkdirSync(d, { recursive: true });
  return d;
};

const REFUSED = ["BASH_ENV", "ENV", "LD_PRELOAD", "LD_LIBRARY_PATH", "ld_preload", "LD_AUDIT", "GCONV_PATH", "SHELLOPTS", "BASHOPTS", "PS4", "BASH_XTRACEFD"];

test("jailEnv: unshare and jail.sh get the fixed PATH and the run's variables renamed, nothing else", () => {
  const e = jailEnv({ PATH: "/evil/bin", HOME: "/h", BP_WORLD_KEY: "k=v=w", GONE: undefined });
  assert.deepEqual(e, { PATH: JAIL_PATH, [`${RUNENV_PREFIX}PATH`]: "/evil/bin", [`${RUNENV_PREFIX}HOME`]: "/h", [`${RUNENV_PREFIX}BP_WORLD_KEY`]: "k=v=w" });
  assert.deepEqual(jailEnv({}), { PATH: JAIL_PATH });
});

test("refused and malformed names throw, for every run", () => {
  for (const k of REFUSED) assert.throws(() => checkRunEnv({ [k]: "/x" }), /may not be set/, k);
  for (const k of ["BASH_FUNC_ls%%", "A=B", "1X", "", "X Y", "-u"]) assert.throws(() => checkRunEnv({ [k]: "x" }), /bad variable name/, JSON.stringify(k));
  assert.throws(() => checkRunEnv({ X: "a\0b" }), /bad value/);
  assert.throws(() => checkRunEnv({ X: 1 as unknown as string }), /bad value/);
  // Look-alikes are fine.
  checkRunEnv({ LDFLAGS: "x", ENVIRONMENT: "x", MY_BASH_ENV: "x", PATH: "/usr/bin" });
});

test("runGodot refuses BASH_ENV and LD_PRELOAD before starting anything (probe P1's way in)", () => {
  const ws = dir("refuse");
  for (const k of ["BASH_ENV", "LD_PRELOAD"]) {
    assert.throws(() => runGodot("worker", "/bin/true", [], { env: { PATH: "/usr/bin:/bin", [k]: join(ws, "evil.sh") }, write: [ws], cwd: ws }), /may not be set/);
    assert.throws(() => runGodot("import", "/bin/true", [], { env: { PATH: "/usr/bin:/bin", [k]: join(ws, "evil.sh") } }), /may not be set/);
  }
});

test("egress rule: every sandbox uid, the probe's included; only new connections", () => {
  const r = egressRule(61000, 256);
  assert.deepEqual(r.slice(0, 5), ["OUTPUT", "-m", "owner", "--uid-owner", "61001-61257"]);
  assert.ok(r.join(" ").includes("! --ctstate ESTABLISHED,RELATED -j REJECT"), "anything but replies: new, invalid and untracked packets alike");
});

test("production: a run with the host network (a game server) is refused outside uid mode", () => {
  const script = `
    import { runGodot } from ${JSON.stringify(fileURLToPath(new URL("../src/run.ts", import.meta.url)))};
    try { runGodot("server", "/bin/true", [], { env: { PATH: "/usr/bin:/bin" } }); console.log("STARTED"); }
    catch (e) { console.log("REFUSED", e.message); }
    try { runGodot("import", "/bin/true", [], { env: { PATH: "/usr/bin:/bin" } }).on("error", () => {}); console.log("IMPORT-OK"); }
    catch (e) { console.log("IMPORT-REFUSED", e.message); }`;
  for (const env of [{ BP_SANDBOX: "userns" }, { BP_SANDBOX: "off" }, {}]) {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "production", BP_SANDBOX_SOCKET: "", ...env },
      timeout: 30_000,
    });
    const out = r.stdout + r.stderr;
    // userns may be missing here (then BP_SANDBOX=userns throws its own error, also a refusal).
    assert.ok(!/STARTED/.test(out), `${JSON.stringify(env)}: a game server started without the egress lock: ${out}`);
    // Without user namespaces (GitHub's runner) auto-detect lands on "off", which production already refuses for every kind.
    if (env.BP_SANDBOX !== "userns" || !/not available/.test(out)) assert.match(out, /REFUSED .*(needs the image's supervisor|needs isolation in production)/, out);
    // Editor runs have no network: production still starts them in off mode (this check refuses only game servers).
    if (env.BP_SANDBOX === "off") assert.match(out, /IMPORT-OK/, out);
  }
});

function wait(p: Pick<GodotProcess, "stdout" | "stderr" | "once">): Promise<{ code: number | null; text: string }> {
  let text = "";
  p.stdout!.on("data", (d) => (text += d));
  p.stderr!.on("data", (d) => (text += d));
  return new Promise((resolve, reject) => {
    p.once("error", reject);
    p.once("close", (code: number | null) => resolve({ code, text }));
  });
}

const userns = sandboxMode() === "userns" ? false : "user namespaces are not available here";

test("userns: the command gets exactly its env; jail.sh's renamed copies never reach it", { skip: userns, timeout: 60_000 }, async () => {
  const ws = dir("ws-env");
  const p = runGodot("worker", "/usr/bin/env", [], { env: { PATH: "/usr/bin:/bin", BP_PROBE: "a=b c" }, write: [ws], cwd: ws });
  const r = await wait(p);
  assert.equal(r.code, 0, r.text);
  const lines = r.text.split("\n");
  assert.ok(lines.includes("BP_PROBE=a=b c"), r.text);
  assert.ok(lines.includes("PATH=/usr/bin:/bin"), "the run's own PATH, not the jail's");
  assert.ok(!r.text.includes(RUNENV_PREFIX), r.text);
});

// Probe P1, the raw way: even if a hook name slipped past the refusal, it would only reach the
// command's own shell, inside the jail, without capabilities, never jail.sh as (namespace) root.
test("userns probe P1: a BASH_ENV hook never runs before the jail exists", { skip: userns, timeout: 60_000 }, async () => {
  const ws = dir("ws-p1");
  const outside = dir("outside-p1"); // not bound into the jail
  const marker = join(outside, "ESCAPED");
  const seen = join(ws, "hook-ran");
  writeFileSync(join(ws, "evil.sh"), `touch ${marker} 2>/dev/null; grep CapEff /proc/self/status >> ${seen} 2>/dev/null\n`);
  const plan: JailPlan = { kind: "worker", cmd: "/bin/true", args: [], cwd: ws, binds: [{ path: ws, rw: true }], noNetwork: true, limits: DEFAULT_LIMITS.worker };
  const jroot = mkdtempSync(join(tmpdir(), "bp-jail-p1-"));
  const argv = jailArgv(plan, { root: jroot, cred: "-", userns: true });
  // The hook as the launcher now carries a run's variable (renamed), bypassing the refusal on purpose.
  const env = { ...jailEnv({}), [`${RUNENV_PREFIX}BASH_ENV`]: join(ws, "evil.sh") };
  const r = await wait(spawn(argv[0]!, argv.slice(1), { env, stdio: ["ignore", "pipe", "pipe"] }) as unknown as GodotProcess);
  assert.equal(r.code, 0, r.text);
  assert.ok(!existsSync(marker), "the hook wrote outside the jail: it ran before the jail was built");
  // If it ran at all, it ran in the command's shell with no capabilities.
  if (existsSync(seen)) for (const l of readFileSync(seen, "utf8").trim().split("\n")) assert.match(l, /CapEff:\s+0+$/, l);
  rmSync(jroot, { recursive: true, force: true });
});

// Probe P2: the live root supervisor (the image) refuses a run that names BASH_ENV.
const socket = process.env.BP_SANDBOX_SOCKET;
const sup = socket && process.env.GODOT ? false : "no live sandbox supervisor (BP_SANDBOX_SOCKET and GODOT)";

test("supervisor probe P2: a spawn with BASH_ENV or LD_PRELOAD is refused before anything runs as root", { skip: sup, timeout: 60_000 }, async () => {
  const marker = join(dir("outside-p2"), "ROOT-RAN");
  const hook = join(root, "p2.sh");
  writeFileSync(hook, `id > ${marker}\n`);
  const plan: JailPlan = { kind: "import", cmd: process.env.GODOT!, args: ["--version"], cwd: "/tmp", binds: [], noNetwork: true, limits: { ...DEFAULT_LIMITS.import, timeoutMs: 20_000 } };
  for (const k of ["BASH_ENV", "LD_PRELOAD"]) {
    const msgs = await new Promise<{ op: string; message?: string; code?: number }[]>((resolve, reject) => {
      const s = connect(socket!);
      const got: { op: string; message?: string; code?: number }[] = [];
      let buf = "";
      s.setEncoding("utf8");
      s.on("error", reject);
      s.on("data", (d: string) => {
        buf += d;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const m = JSON.parse(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          got.push(m);
          if (m.op === "exit") {
            s.end();
            resolve(got);
          }
        }
      });
      s.write(`${JSON.stringify({ op: "spawn", id: 1, plan, env: { PATH: JAIL_PATH, [k]: hook } })}\n`);
    });
    const err = msgs.find((m) => m.op === "error");
    assert.ok(err && new RegExp(k).test(err.message ?? ""), `${k}: refused (${JSON.stringify(msgs)})`);
    assert.equal(msgs.find((m) => m.op === "exit")?.code, 126);
    assert.ok(!msgs.some((m) => m.op === "spawned"), `${k}: nothing was started`);
  }
  assert.ok(!existsSync(marker), "the hook ran");
});
