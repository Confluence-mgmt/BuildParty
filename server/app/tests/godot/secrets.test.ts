// T-26b acceptance, on real Godot: no Godot process that runs party code sees
// the app's secrets, and party games that would run code inside the editor
// are refused before Godot opens them.
//   1. the game server (LocalGameHost + godotLaunch): a party game whose
//      autoload prints OS.get_environment(...) for each secret prints nothing;
//   2. the queue's parse gate (rebaseGate: --import and --check-only), the
//      per-party web export (LiveWorlds exportWeb) and the hot-reload import
//      (livereload importGame): Godot runs through a wrapper that records the
//      env it was given, and the run still works;
//   3. the threat is real: a @tool autoload and an enabled editor plugin both
//      run during `godot --import` and read the env; under godotEnv() they
//      read nothing;
//   4. a game enabling an editor plugin, or with a @tool script, is refused
//      by all three editor paths before Godot starts.
// Needs GODOT (scripts/ci/install-godot.sh --templates); skipped without it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { godotEnv, godotLaunch, LocalGameHost, PortPool } from "../../../gamehost/src/index.ts";
import { freeRange, until } from "../../../gamehost/tests/helpers.ts";
import { importGame } from "../../../livereload/src/index.ts";
import { LiveWorlds } from "../../src/live.ts";
import { rebaseGate } from "../../src/queue.ts";

const GODOT = process.env.GODOT ?? process.env.BP_GODOT;
const REPO = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const SECRETS = ["ANTHROPIC_API_KEY", "BP_TICKET_KEY", "TICKET_SECRET", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "R2_SECRET_ACCESS_KEY", "FLY_API_TOKEN", "OPENAI_API_KEY"];
const root = mkdtempSync(join(tmpdir(), "bp-secrets-"));
const saved: Record<string, string | undefined> = {};
const skip = !GODOT && "needs GODOT";

type GateInput = Parameters<ReturnType<typeof rebaseGate>["run"]>[0];

const leakScript = (tool: boolean) =>
  `${tool ? "@tool\n" : ""}extends Node\nfunc _ready():\n${SECRETS.map((n) => `\tprint("T26B_ENV ${n}=[", OS.get_environment("${n}"), "]")`).join("\n")}\n\tprint("T26B_ENV HOME=[", OS.get_environment("HOME"), "]")\n`;

/** mp-smoke plus an autoload that prints every secret's value. */
function leakyGame(dir: string, opts: { tool?: boolean; plugin?: boolean; hidden?: boolean } = {}): string {
  cpSync(join(REPO, "games/mp-smoke"), dir, { recursive: true, filter: (p) => !p.includes("/.godot") && !p.endsWith("/tests") && !p.includes("/addons/gut") });
  // hidden: a @tool autoload in .buildparty/ (review finding: a first check skipped that folder).
  const leak = opts.hidden ? ".buildparty/leak.gd" : "leak.gd";
  mkdirSync(dirname(join(dir, leak)), { recursive: true });
  writeFileSync(join(dir, leak), leakScript(!!opts.tool || !!opts.hidden));
  let cfg = readFileSync(join(dir, "project.godot"), "utf8").replace("[autoload]\n", `[autoload]\n\nLeak="*res://${leak}"\n`);
  if (opts.plugin) {
    mkdirSync(join(dir, "addons/evil"), { recursive: true });
    writeFileSync(join(dir, "addons/evil/plugin.cfg"), '[plugin]\nname="evil"\ndescription=""\nauthor=""\nversion="1"\nscript="plugin.gd"\n');
    writeFileSync(join(dir, "addons/evil/plugin.gd"), `@tool\nextends EditorPlugin\nfunc _enter_tree():\n\tprint("T26B_ENV plugin=[", OS.get_environment("ANTHROPIC_API_KEY"), "]")\n`);
    cfg += '\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/evil/plugin.cfg")\n';
  }
  writeFileSync(join(dir, "project.godot"), cfg);
  return dir;
}

/** The secret values a Godot output line shows (empty when none leaked). */
function leaked(output: string): string[] {
  return [...output.matchAll(/T26B_ENV (\w+)=\[([^\]]*)\]/g)].filter(([, n, v]) => n !== "HOME" && v !== "").map(([, n, v]) => `${n}=${v}`);
}

/** A Godot that first writes the env it got to dumpDir/<n>.env, then runs the real one. */
function wrapper(name: string): { bin: string; dumps: () => Record<string, string>[] } {
  const dumpDir = join(root, `${name}-dumps`);
  mkdirSync(dumpDir, { recursive: true });
  const bin = join(root, `${name}-godot-wrap`);
  writeFileSync(bin, `#!/bin/sh\nenv > "${dumpDir}/$$-$(od -An -N4 -tx4 /dev/urandom | tr -d ' ').env"\nexec "${GODOT}" "$@"\n`);
  chmodSync(bin, 0o755);
  // T-26c: Godot runs in a sandbox that sees only its own folders; let the wrapper record and reach the real Godot.
  const extra = [`rw:${dumpDir}`, `ro:${dirname(resolve(GODOT!))}`];
  process.env.BP_SANDBOX_TEST_BINDS = [...(process.env.BP_SANDBOX_TEST_BINDS ?? "").split(",").filter(Boolean), ...extra].join(",");
  return {
    bin,
    dumps: () =>
      readdirSync(dumpDir).map((f) =>
        Object.fromEntries(
          readFileSync(join(dumpDir, f), "utf8")
            .split("\n")
            .filter((l) => l.includes("="))
            .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
        ),
      ),
  };
}

function assertClean(dumps: Record<string, string>[], what: string): void {
  assert.ok(dumps.length > 0, `${what}: Godot ran`);
  for (const env of dumps) {
    for (const n of SECRETS) assert.equal(env[n], undefined, `${what}: ${n} reached Godot`);
    assert.ok(!Object.values(env).some((v) => v.startsWith("t26b-")), `${what}: a secret value reached Godot`);
    assert.ok(env.HOME && env.HOME !== process.env.HOME, `${what}: Godot gets its own HOME`);
  }
}

before(() => {
  for (const n of SECRETS) {
    saved[n] = process.env[n];
    process.env[n] = `t26b-${n}`;
  }
});
after(() => {
  for (const n of SECRETS) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  rmSync(root, { recursive: true, force: true });
});

describe("party code never sees the app's secrets", { skip }, () => {
  test("the threat: @tool autoloads and editor plugins run in `godot --import`, and under godotEnv() they read nothing", { timeout: 240_000 }, () => {
    // Positive control with the app's env (what T-26 did): the editor code reads the key.
    const raw = leakyGame(join(root, "control-raw"), { tool: true, plugin: true });
    const rawOut = execFileSync(GODOT!, ["--headless", "--path", raw, "--import"], { encoding: "utf8", env: process.env, timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] });
    assert.ok(leaked(rawOut).includes("ANTHROPIC_API_KEY=t26b-ANTHROPIC_API_KEY"), `control: the @tool autoload read the key\n${rawOut.slice(-2000)}`);
    assert.ok(leaked(rawOut).includes("plugin=t26b-ANTHROPIC_API_KEY"), "control: the editor plugin read the key");
    const g = godotEnv();
    try {
      const safe = leakyGame(join(root, "control-safe"), { tool: true, plugin: true });
      const out = execFileSync(GODOT!, ["--headless", "--path", safe, "--import"], { encoding: "utf8", env: g.env, timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] });
      assert.match(out, /T26B_ENV ANTHROPIC_API_KEY=\[\]/, "the probe ran");
      assert.deepEqual(leaked(out), []);
    } finally {
      g.dispose();
    }
  });

  test("the game server: a party game's autoload reads no secret", { timeout: 180_000 }, async () => {
    const worlds = join(root, "worlds");
    const game = leakyGame(join(worlds, "leaky"));
    const g = godotEnv();
    execFileSync(GODOT!, ["--headless", "--path", game, "--import"], { stdio: "ignore", env: g.env, timeout: 180_000 });
    g.dispose();
    const range = await freeRange(2);
    const host = new LocalGameHost({ ports: new PortPool(range.from, range.to), launch: godotLaunch(GODOT!, worlds), dataRoot: join(root, "data"), readyTimeoutMs: 60_000 });
    try {
      await host.start({ partyId: "p-leak", gameSlug: "leaky", version: "main" });
      await until("the probe printed", () => host.logs("p-leak").some((l) => /T26B_ENV HOME=/.test(l.line)), 60_000);
      const text = host.logs("p-leak").map((l) => l.line).join("\n");
      assert.match(text, /T26B_ENV ANTHROPIC_API_KEY=\[\]/);
      assert.deepEqual(leaked(text), []);
      const home = /T26B_ENV HOME=\[([^\]]*)\]/.exec(text)?.[1];
      assert.ok(home && home.startsWith(join(root, "data")), `HOME is in the world's own data folder (${home})`);
    } finally {
      await host.close();
    }
  });

  test("the queue's parse gate: Godot gets godotEnv() for --import and --check-only", { timeout: 240_000 }, async () => {
    const w = wrapper("gate");
    const live = leakyGame(join(root, "gate-live"));
    const copy = join(root, "gate-copy");
    cpSync(live, copy, { recursive: true });
    // A changed script, and a class_name change so the gate imports the copy (an editor run).
    writeFileSync(join(copy, "counter.gd"), `class_name T26bCounter\n${readFileSync(join(copy, "counter.gd"), "utf8")}`);
    const r = await rebaseGate(w.bin, live).run({ copyDir: copy, outDir: join(root, "gate-out") } as GateInput);
    assert.equal(r.accepted, true, r.reason ?? "");
    assert.ok(w.dumps().length >= 2, "import and check-only both ran");
    assertClean(w.dumps(), "parse gate");
  });

  test("the per-party web export: Godot gets godotEnv() and the export works", { timeout: 300_000 }, async () => {
    const w = wrapper("web");
    const src = leakyGame(join(root, "web-src"));
    const g = godotEnv();
    execFileSync(GODOT!, ["--headless", "--path", src, "--import"], { stdio: "ignore", env: g.env, timeout: 180_000 });
    g.dispose();
    const live = new LiveWorlds({ godot: w.bin, gamesDir: join(root, "web-games"), workDir: join(root, "web-work"), patchDir: join(root, "web-patches"), log: () => {} });
    const out = join(root, "web-out", "v1");
    const ok = await (live as unknown as { exportWeb(src: string, out: string): Promise<boolean> }).exportWeb(src, out);
    assert.equal(ok, true, existsSync(`${out}.export.log`) ? readFileSync(`${out}.export.log`, "utf8").slice(-2000) : "no log");
    assertClean(w.dumps(), "web export");
  });

  test("the hot-reload import: Godot gets godotEnv()", { timeout: 240_000 }, async () => {
    const w = wrapper("reload");
    const dir = leakyGame(join(root, "reload-game"));
    await importGame(w.bin, dir, join(root, "reload-import.log"));
    assert.ok(existsSync(join(dir, ".godot")));
    assertClean(w.dumps(), "hot-reload import");
  });
});

describe("party games with editor code are refused before Godot starts", { skip }, () => {
  for (const [kind, opts] of [["an enabled editor plugin", { plugin: true }], ["a @tool script", { tool: true }], ["a @tool autoload in .buildparty", { hidden: true }]] as const) {
    test(`${kind}: parse gate, web export and hot-reload import all refuse it`, { timeout: 60_000 }, async () => {
      const name = kind.replace(/\W+/g, "-");
      const w = wrapper(`refuse-${name}`);
      const live = leakyGame(join(root, `refuse-${name}-live`));
      const bad = leakyGame(join(root, `refuse-${name}-copy`), opts);
      const gate = await rebaseGate(w.bin, live).run({ copyDir: bad, outDir: join(root, `refuse-${name}-out`) } as GateInput);
      assert.equal(gate.accepted, false);
      assert.match(gate.reason ?? "", /Party games may not run code inside the Godot editor/);
      assert.match(gate.reason ?? "", "plugin" in opts ? /editor plugins/ : "hidden" in opts ? /@tool \(\.buildparty\/leak\.gd\)/ : /@tool \(leak\.gd\)/);
      const lw = new LiveWorlds({ godot: w.bin, gamesDir: join(root, "rg"), workDir: join(root, "rw"), patchDir: join(root, "rp"), log: () => {} });
      const out = join(root, `refuse-${name}-web`, "v1");
      assert.equal(await (lw as unknown as { exportWeb(src: string, out: string): Promise<boolean> }).exportWeb(bad, out), false);
      assert.match(readFileSync(`${out}.export.log`, "utf8"), /may not run code inside the Godot editor/);
      await assert.rejects(importGame(w.bin, bad, join(root, `refuse-${name}.log`)), /may not run code inside the Godot editor/);
      assert.equal(w.dumps().length, 0, "Godot never started");
    });
  }
});
