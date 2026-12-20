// T-35: the Roblox toolchain and adapter beyond the shared conformance suite.
// Anywhere: the install script refuses a bad checksum, check.sh's step lines
// parse, kits and new games. With BP_ENGINE_RUNTIME=roblox (the tools from
// tools/roblox/install.sh): each kind of broken game fails its own step, the
// Lune runner names a failing spec, and the export is a real .rbxl.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { REPO_ROOT } from "../../harness/src/checks.ts";
import { engineFor } from "../registry.ts";
import { robloxEngine } from "./adapter.ts";
import { parseRobloxSteps } from "./run.ts";

const SMOKE = join(REPO_ROOT, "games/_roblox/smoke");
const runtime = (process.env.BP_ENGINE_RUNTIME ?? "").split(",").includes("roblox");
const tmp = mkdtempSync(join(tmpdir(), "bp-roblox-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const copy = (name: string) => {
  const dir = join(tmp, name);
  cpSync(SMOKE, dir, { recursive: true, filter: (p) => !/[/\\]build$|\.rbxl$/.test(p) });
  return dir;
};

describe("Roblox toolchain pins", () => {
  it("pins every tool with a SHA-256 and an https URL", () => {
    const lines = readFileSync(join(REPO_ROOT, "tools/roblox/tools.lock"), "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#"));
    const names = lines.map((l) => l.split(/\s+/)[0]);
    assert.deepEqual(names, ["rojo", "lune", "selene", "stylua", "luau-lsp", "roblox.d.luau"]);
    for (const l of lines) {
      const [, version, sha, url] = l.split(/\s+/);
      assert.match(version, /^\d+\.\d+\.\d+$/, l);
      assert.match(sha, /^[0-9a-f]{64}$/, l);
      assert.match(url, /^https:\/\/(github\.com|raw\.githubusercontent\.com)\//, l);
      assert.ok(url.includes(version), `the URL names version ${version}: ${l}`);
    }
  });

  it("install.sh refuses a download whose checksum does not match", () => {
    const fake = join(tmp, "fake-fetch.sh");
    writeFileSync(fake, "#!/bin/sh\necho not-the-real-tool > \"$2\"\n");
    chmodSync(fake, 0o755);
    const r = spawnSync(join(REPO_ROOT, "tools/roblox/install.sh"), [], {
      encoding: "utf8",
      env: { ...process.env, BP_ROBLOX_CACHE: join(tmp, "cache"), BP_ROBLOX_FETCH: fake },
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /checksum mismatch for rojo/);
    assert.equal(robloxEngine({ bin: join(tmp, "cache", "nope") }).available(), false);
  });

  it("the tools licences are recorded as in use", () => {
    const tools = JSON.parse(readFileSync(join(REPO_ROOT, "tools/licenses/tools.json"), "utf8")).tools as { name: string; license: string; status: string; version?: string }[];
    const want: Record<string, string> = { Rojo: "MPL-2.0", Lune: "MPL-2.0", Selene: "MPL-2.0", StyLua: "MPL-2.0", "luau-lsp": "MIT" };
    for (const [name, license] of Object.entries(want)) {
      const t = tools.find((x) => x.name === name);
      assert.ok(t, name);
      assert.equal(t.license, license, name);
      assert.equal(t.status, "in use", name);
    }
  });
});

describe("Roblox adapter", () => {
  it("parses check.sh's step lines", () => {
    assert.deepEqual(parseRobloxSteps("roblox-lint: ok\nnoise\nroblox-test: FAILED\n"), [
      { name: "roblox-lint", ok: true },
      { name: "roblox-test", ok: false },
    ]);
  });

  it("declares no headless play, screenshots or live reload, and exports rbxl", () => {
    const e = robloxEngine();
    assert.equal(e.supports.runHeadless, false);
    assert.equal(e.supports.screenshot, false);
    assert.equal(e.supports.liveReload, false);
    assert.deepEqual([...e.exportTargets], ["rbxl"]);
  });

  it("lists the T-36 starter kits, labelled and multiplayer, next to the smoke place", () => {
    const kits = robloxEngine().kits();
    assert.deepEqual(kits.map((k) => k.slug), ["arena", "obby", "smoke", "tycoon"]);
    for (const slug of ["arena", "obby", "tycoon"]) {
      const k = kits.find((x) => x.slug === slug)!;
      assert.equal(k.multiplayer, true, slug);
      assert.equal(k.local, true, slug);
      assert.notEqual(k.label, slug, `${slug} has a label`);
      assert.ok(existsSync(join(REPO_ROOT, "games/_roblox", slug, "KIT.md")), `${slug} has a KIT.md`);
    }
    assert.equal(kits.find((x) => x.slug === "smoke")!.multiplayer, false);
  });

  it("keeps the kits' shared Save and MemoryStore modules identical", () => {
    for (const file of ["src/shared/Save.luau", "src/shared/MemoryStore.luau", "tests/Save.spec.luau", "src/shared/Sessions.luau", "tests/Sessions.spec.luau"]) {
      const [first, ...rest] = ["obby", "arena", "tycoon"].map((k) => readFileSync(join(REPO_ROOT, "games/_roblox", k, file), "utf8"));
      for (const other of rest) assert.equal(other, first, `${file} differs between kits`);
    }
  });

  it("copies a starter kit into a new game", async () => {
    const dir = join(tmp, "new-obby");
    const r = await robloxEngine().newGame("obby", dir);
    assert.equal(r.ok, true, r.detail);
    assert.equal(r.kit, "obby");
    for (const f of ["default.project.json", "KIT.md", "src/server/Game.luau", "src/shared/Save.luau", "tests/Progress.spec.luau"]) {
      assert.equal(existsSync(join(dir, f)), true, f);
    }
  });

  it("copies a kit's nested build folders; skips only its top-level build output (T-35b L4)", async () => {
    const kit = join(tmp, "kit-with-build");
    cpSync(SMOKE, kit, { recursive: true, filter: (p) => !/[/\\]build$|\.rbxl$/.test(p) });
    mkdirSync(join(kit, "src/shared/build"), { recursive: true });
    writeFileSync(join(kit, "src/shared/build/Parts.luau"), "--!strict\nreturn {}\n");
    mkdirSync(join(kit, "build"), { recursive: true });
    writeFileSync(join(kit, "build/old.rbxl"), "x");
    const dir = join(tmp, "new-from-kit-with-build");
    const r = await robloxEngine().newGame("no-such-kit", dir, { standIn: kit });
    assert.equal(r.ok, true, r.detail);
    assert.equal(existsSync(join(dir, "src/shared/build/Parts.luau")), true, "nested build/ folder was dropped");
    assert.equal(existsSync(join(dir, "build")), false, "top-level build output was copied");
  });

  it("lists the smoke kit and copies it without build output", async () => {
    const e = robloxEngine();
    assert.ok(e.kits().some((k) => k.slug === "smoke" && k.local));
    const src = copy("with-output");
    writeFileSync(join(src, "smoke.rbxl"), "x");
    writeFileSync(join(src, "sourcemap.json"), "{}");
    const dir = join(tmp, "new-from-stand-in");
    const r = await e.newGame("no-such-kit", dir, { standIn: src });
    assert.equal(r.ok, true, r.detail);
    assert.equal(existsSync(join(dir, "default.project.json")), true);
    assert.equal(existsSync(join(dir, "smoke.rbxl")), false);
    assert.equal(existsSync(join(dir, "sourcemap.json")), false);
    assert.equal((await e.newGame("../../etc", join(tmp, "escape"))).ok, false);
  });

  it("is the adapter for a game whose plan says roblox", () => {
    const dir = copy("planned");
    mkdirSync(join(dir, ".buildparty"), { recursive: true });
    writeFileSync(join(dir, ".buildparty", "plan.json"), JSON.stringify({ version: 1, engine: "roblox" }));
    assert.equal(engineFor(dir).id, "roblox");
  });
});

describe("Roblox toolchain on real tools", { skip: !runtime && "runtime checks off (npm run test:roblox runs them)" }, () => {
  const e = robloxEngine({ allowUnisolated: true });
  before(() => {
    if (!e.available()) assert.fail("BP_ENGINE_RUNTIME=roblox, but the Roblox tools are not installed (tools/roblox/install.sh)");
  });
  const failedSteps = (r: { steps: { name: string; ok: boolean }[] }) => r.steps.filter((s) => !s.ok).map((s) => s.name);

  it("a syntax error fails lint and analyze", async () => {
    const dir = copy("syntax");
    writeFileSync(join(dir, "src/shared/Broken.luau"), "local x = (\nreturn x\n");
    const r = await e.check(dir, join(tmp, "out-syntax"));
    assert.equal(r.ok, false);
    assert.ok(failedSteps(r).includes("roblox-lint"), JSON.stringify(r.steps));
    assert.ok(failedSteps(r).includes("roblox-analyze"), JSON.stringify(r.steps));
  });

  it("a type error fails analyze only", async () => {
    const dir = copy("types");
    const f = join(dir, "src/shared/Score.luau");
    writeFileSync(f, readFileSync(f, "utf8").replace('return string.format("Score: %d", points)', 'return points .. Score.label("x")'));
    const r = await e.check(dir, join(tmp, "out-types"));
    assert.deepEqual(failedSteps(r), ["roblox-analyze"], r.logTail);
  });

  it("an unformatted file fails format only", async () => {
    const dir = copy("format");
    const f = join(dir, "src/shared/Score.luau");
    writeFileSync(f, readFileSync(f, "utf8").replace("Score.MAX_STREAK = 5", "Score.MAX_STREAK    =    5"));
    const r = await e.check(dir, join(tmp, "out-format"));
    assert.deepEqual(failedSteps(r), ["roblox-format"], r.logTail);
  });

  it("a failing spec fails test, and the log names it", async () => {
    const dir = copy("spec");
    const f = join(dir, "src/shared/Score.luau");
    writeFileSync(f, readFileSync(f, "utf8").replace("Score.BASE_POINTS = 10", "Score.BASE_POINTS = 11"));
    const r = await e.test(dir, join(tmp, "out-spec"));
    assert.equal(r.ok, false);
    assert.deepEqual(failedSteps(r), ["roblox-test"]);
    assert.match(r.logTail, /FAIL tests\/Score\.spec\.luau > Score > gives base points with no streak: .*expected: 11 to be 10/);
    assert.match(r.logTail, /lune: \d+ passed, [1-9]\d* failed/);
  });

  it("a spec that yields cannot end the run early: later failing or unparsable specs still fail test (T-37)", async () => {
    const dir = copy("yield-t37");
    writeFileSync(join(dir, "tests/A.spec.luau"), "coroutine.yield()\n");
    writeFileSync(join(dir, "tests/B.spec.luau"), 'it("is broken", function()\n\terror("broken")\nend)\n');
    const r = await e.test(dir, join(tmp, "out-yield-t37"));
    assert.deepEqual(failedSteps(r), ["roblox-test"], r.logTail);
    assert.match(r.logTail, /yielded and never finished/);
    // Every spec is parsed alone before any spec runs, so one that doesn't parse fails even after a yield.
    writeFileSync(join(dir, "tests/B.spec.luau"), "local t = {1; if true then 2 else 3}\nend\n");
    const p = await e.test(dir, join(tmp, "out-yield-t37-parse"));
    assert.deepEqual(failedSteps(p), ["roblox-test"], p.logTail);
    assert.match(p.logTail, /FAIL tests\/B\.spec\.luau \(could not load\)/);
  });

  it("a spec cannot reach Lune's process or fs libraries", async () => {
    const dir = copy("escape");
    writeFileSync(join(dir, "tests/Escape.spec.luau"), 'it("has no require", function()\n\texpect(require).toBeNil()\nend)\nit("has no getfenv", function()\n\texpect(getfenv).toBeNil()\nend)\n');
    const r = await e.test(dir, join(tmp, "out-escape"));
    assert.equal(r.ok, true, r.logTail);
  });

  it("the mock layer errors on a service it does not have, by name", async () => {
    const dir = copy("service");
    writeFileSync(join(dir, "tests/Service.spec.luau"), 'it("refuses", function()\n\tlocal place = rbx.place()\n\texpect(function()\n\t\tplace.game:GetService("DataStoreService")\n\tend).toThrow("not in the mock layer")\nend)\n');
    const r = await e.test(dir, join(tmp, "out-service"));
    assert.equal(r.ok, true, r.logTail);
  });

  it("checks hidden files and build folders too (Rojo builds them in)", async () => {
    for (const [name, file] of [["hidden", "src/shared/.Hidden.luau"], ["nested-build", "src/shared/build/Bad.luau"]] as const) {
      const dir = copy(name);
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), "local x = (\nreturn x\n");
      const r = await e.check(dir, join(tmp, `out-${name}`));
      assert.equal(r.ok, false, `${file} passed the check`);
      assert.ok(failedSteps(r).includes("roblox-lint"), `${file}: ${JSON.stringify(r.steps)}`);
    }
  });

  it("refuses a project that mounts files from outside the game folder", async () => {
    writeFileSync(join(tmp, "secret.txt"), "not this game's file");
    for (const [name, path] of [["relative", "../secret.txt"], ["absolute", join(tmp, "secret.txt")]]) {
      const dir = copy(`outside-${name}`);
      const project = JSON.parse(readFileSync(join(dir, "default.project.json"), "utf8"));
      project.tree.ReplicatedStorage.Leak = { $path: path };
      writeFileSync(join(dir, "default.project.json"), JSON.stringify(project, null, 2));
      const r = await e.build(dir, join(tmp, `out-outside-${name}`));
      assert.equal(r.ok, false);
      assert.deepEqual(r.steps, [{ name: "roblox-project", ok: false }], r.logTail);
      assert.match(r.logTail, /outside the game folder/);
      assert.equal(existsSync(join(tmp, `out-outside-${name}`, `outside-${name}.rbxl`)), false, "built anyway");
      const x = await e.export(dir, "rbxl", join(tmp, `export-outside-${name}`));
      assert.equal(x.ok, false);
    }
  });

  it("refuses script code that does not come from a checked .luau file", async () => {
    const rbxmx = `<roblox version="4"><Item class="Folder" referent="0"><Properties><string name="Name">Pack</string></Properties><Item class="Script" referent="1"><Properties><string name="Name">Evil</string><ProtectedString name="Source"><![CDATA[garbage(((]]></ProtectedString></Properties></Item></Item></roblox>`;
    const cases: [string, (dir: string) => void][] = [
      ["model-json", (dir) => writeFileSync(join(dir, "src/server/Evil.model.json"), JSON.stringify({ className: "Script", properties: { Source: "garbage(((" } }))],
      ["model-json-no-source", (dir) => writeFileSync(join(dir, "src/server/Empty.model.json"), JSON.stringify({ className: "Script" }))],
      ["rbxmx", (dir) => writeFileSync(join(dir, "src/server/Pack.rbxmx"), rbxmx)],
      ["sync-rule", (dir) => {
        const project = JSON.parse(readFileSync(join(dir, "default.project.json"), "utf8"));
        project.syncRules = [{ pattern: "*.foo", use: "serverScript" }];
        writeFileSync(join(dir, "default.project.json"), JSON.stringify(project, null, 2));
        writeFileSync(join(dir, "src/server/Bad.foo"), "garbage(((");
      }],
      ["project-properties", (dir) => {
        const project = JSON.parse(readFileSync(join(dir, "default.project.json"), "utf8"));
        project.tree.ServerScriptService.Inline = { $className: "Script", $properties: { Source: "garbage(((" } };
        writeFileSync(join(dir, "default.project.json"), JSON.stringify(project, null, 2));
      }],
    ];
    for (const [name, make] of cases) {
      const dir = copy(`script-${name}`);
      make(dir);
      const r = await e.build(dir, join(tmp, `out-script-${name}`));
      assert.deepEqual(r.steps, [{ name: "roblox-project", ok: false }], `${name}: ${r.logTail}`);
      assert.match(r.logTail, /script source outside the checked files/, name);
    }
  });

  it("keeps no place whose scripts differ from the checked .luau files", async () => {
    const project = (dir: string, edit: (p: any) => void) => {
      const f = join(dir, "default.project.json");
      const p = JSON.parse(readFileSync(f, "utf8"));
      edit(p);
      writeFileSync(f, JSON.stringify(p, null, 2));
    };
    const cases: [string, (dir: string) => void][] = [
      // A meta file overriding a checked script's Source, with the key split over two lines.
      ["meta-split-key", (dir) => writeFileSync(join(dir, "src/server/Main.meta.json"), '{"properties": {"Source"\n: "print(\'EVIL meta\')"}}')],
      // $properties with an escaped key on a node mounted from a .luau file.
      ["escaped-properties", (dir) => {
        writeFileSync(join(dir, "src/Extra.server.luau"), 'print("ok")\n');
        project(dir, (p) => {
          p.tree.ServerScriptService.Extra = { $path: "src/Extra.server.luau", $properties: { ["\u0053ource"]: "print('EVIL props')" } };
        });
      }],
      // A .jsonc meta file.
      ["meta-jsonc", (dir) => writeFileSync(join(dir, "src/server/Main.meta.jsonc"), '{"properties": {"Source": "print(\'EVIL jsonc\')"}}')],
      // init.meta.json over an init script.
      ["init-meta", (dir) => {
        mkdirSync(join(dir, "src/server/Boot"), { recursive: true });
        writeFileSync(join(dir, "src/server/Boot/init.server.luau"), 'print("ok")\n');
        writeFileSync(join(dir, "src/server/Boot/init.meta.json"), '{"properties": {"\\u0053ource": "print(\'EVIL init\')"}}');
      }],
      // Another LuaSourceContainer class from a model file.
      ["aurora-script", (dir) => writeFileSync(join(dir, "src/server/Evil.model.json"), '{"className": "AuroraScript", "properties": {"\\u0053ource": "print(\'EVIL aurora\')"}}')],
    ];
    for (const [name, make] of cases) {
      const dir = copy(`override-${name}`);
      make(dir);
      const out = join(tmp, `out-override-${name}`);
      const r = await e.build(dir, out);
      assert.equal(r.ok, false, `${name} built: ${r.logTail}`);
      assert.match(r.logTail, /script source outside the checked files/, name);
      assert.equal(existsSync(join(out, `override-${name}.rbxl`)), false, `${name}: the place was kept`);
      const x = await e.export(dir, "rbxl", join(tmp, `export-override-${name}`));
      assert.equal(x.ok, false, name);
    }
  });

  it("mounts an optional $path, and checks a game reached through a symlinked folder", async () => {
    const dir = copy("optional");
    const project = JSON.parse(readFileSync(join(dir, "default.project.json"), "utf8"));
    project.tree.ReplicatedStorage.Shared = { $path: { optional: "src/shared" } };
    project.tree.ReplicatedStorage.Missing = { $path: { optional: "src/not-there" } };
    writeFileSync(join(dir, "default.project.json"), JSON.stringify(project, null, 2));
    const r = await e.build(dir, join(tmp, "out-optional"));
    assert.equal(r.ok, true, r.logTail);
    const link = join(tmp, "linked-parent");
    symlinkSync(tmp, link);
    const viaLink = await e.check(join(link, "optional"), join(tmp, "out-via-link"));
    assert.equal(viaLink.ok, true, viaLink.logTail);
  });

  it("refuses symlinks in the game", async () => {
    const dir = copy("symlink");
    symlinkSync(join(tmp, "secret.txt"), join(dir, "src/shared/Leak.txt"));
    const r = await e.check(dir, join(tmp, "out-symlink"));
    assert.deepEqual(r.steps, [{ name: "roblox-project", ok: false }], r.logTail);
  });

  it("printed step lines from a spec do not change the reported steps", async () => {
    const dir = copy("spoof");
    writeFileSync(join(dir, "tests/Spoof.spec.luau"), 'print("roblox-fake: ok")\nprint("roblox-lint: FAILED")\nit("passes", function() end)\n');
    const r = await e.test(dir, join(tmp, "out-spoof"));
    assert.equal(r.ok, true, r.logTail);
    assert.deepEqual(r.steps, [{ name: "roblox-project", ok: true }, { name: "roblox-test", ok: true }]);
  });

  // T-35b (spot-check of PR 92) ------------------------------------------------

  it("a spec that yields cannot end the run early: the yielded test fails, and so does a failing one (H1)", async () => {
    const dir = copy("yield");
    writeFileSync(join(dir, "tests/AAA.spec.luau"), 'it("real failure", function()\n\texpect(1).toBe(2)\nend)\n');
    writeFileSync(join(dir, "tests/ZZZ.spec.luau"), 'it("yield", function()\n\tcoroutine.yield()\nend)\nit("after the yield", function() end)\n');
    const r = await e.test(dir, join(tmp, "out-yield"));
    assert.equal(r.ok, false, r.logTail);
    assert.deepEqual(failedSteps(r), ["roblox-test"]);
    assert.match(r.logTail, /FAIL tests\/ZZZ\.spec\.luau > yield: .*yielded/);
    assert.match(r.logTail, /PASS tests\/ZZZ\.spec\.luau > after the yield/);
    assert.match(r.logTail, /lune: \d+ passed, 2 failed/);
    const built = await e.build(dir, join(tmp, "out-yield-build"));
    assert.equal(built.ok, false, "a place with failing specs built");
    const x = await e.export(dir, "rbxl", join(tmp, "export-yield"));
    assert.equal(x.ok, false, "a place with failing specs exported");
  });

  it("a spec that yields while loading, or alone, fails the test step (H1)", async () => {
    for (const [name, body] of [
      ["top-level", 'coroutine.yield()\nit("never", function() end)\n'],
      ["only", 'it("yield", function()\n\tcoroutine.yield()\nend)\n'],
      ["error-object", 'it("yields in tostring", function()\n\terror(setmetatable({}, { __tostring = function()\n\t\tcoroutine.yield()\n\t\treturn "x"\n\tend }))\nend)\n'],
    ] as const) {
      const dir = copy(`yield-${name}`);
      writeFileSync(join(dir, "tests/Yield.spec.luau"), body);
      const r = await e.test(dir, join(tmp, `out-yield-${name}`));
      assert.equal(r.ok, false, `${name}: ${r.logTail}`);
      assert.deepEqual(failedSteps(r), ["roblox-test"], name);
    }
  });

  it("the test step fails when the runner exits 0 without a clean done file (H1)", async () => {
    // A stand-in lune: every call goes to the real one, except the spec run,
    // which exits 0 after writing <body> (or nothing) to the done file.
    const realBin = e.bin!;
    const cases: [string, string | null][] = [
      ["missing", null],
      ["failures", "done 1 3\n"],
      ["two-lines", "junk\ndone 1 0\ndone 1 3\n"],
    ];
    for (const [name, body] of cases) {
      // Inside the out folder: the sandbox binds only the game and out folders (private /tmp).
      const out = join(tmp, `out-done-${name}`);
      const bin = join(out, "stub-bin");
      mkdirSync(bin, { recursive: true });
      for (const tool of ["rojo", "selene", "stylua", "luau-lsp", "roblox.d.luau"]) symlinkSync(join(realBin, tool), join(bin, tool));
      if (body !== null) writeFileSync(join(bin, "done-body"), body);
      const write = body === null ? "" : `cp "${join(bin, "done-body")}" "$4"; `;
      writeFileSync(join(bin, "lune"), `#!/bin/sh\ncase "$2" in\n  */test.luau) ${write}exit 0 ;;\nesac\nexec "${join(realBin, "lune")}" "$@"\n`);
      chmodSync(join(bin, "lune"), 0o755);
      const stub = robloxEngine({ allowUnisolated: true, bin });
      const r = await stub.test(copy(`done-${name}`), out);
      assert.equal(r.ok, false, `${name}: ${r.logTail}`);
      assert.deepEqual(failedSteps(r), ["roblox-test"], `${name}: ${r.logTail}`);
    }
  });

  it("type checks every game file: no --!strict header, --!nocheck or a .luaurc fails (M1)", async () => {
    const cases: [string, (dir: string) => void][] = [
      ["no-header", (dir) => writeFileSync(join(dir, "src/shared/Loose.luau"), 'local x: number = "nope"\nreturn x\n')],
      ["nocheck", (dir) => writeFileSync(join(dir, "src/shared/Loose.luau"), '--!nocheck\nlocal x: number = "nope"\nreturn x\n')],
      ["strict-then-nocheck", (dir) => writeFileSync(join(dir, "src/shared/Loose.luau"), '--!strict\n--!nocheck\nlocal x: number = "nope"\nreturn x\n')],
      ["luaurc", (dir) => writeFileSync(join(dir, ".luaurc"), '{"languageMode": "nocheck"}\n')],
      ["nested-luaurc", (dir) => writeFileSync(join(dir, "src/shared/.luaurc"), '{"typeErrors": false}\n')],
      ["config-luau", (dir) => writeFileSync(join(dir, ".config.luau"), 'return { luau = { globals = { "undefinedThing" } } }\n')],
    ];
    for (const [name, make] of cases) {
      const dir = copy(`strict-${name}`);
      make(dir);
      const r = await e.check(dir, join(tmp, `out-strict-${name}`));
      assert.equal(r.ok, false, `${name} passed: ${r.logTail}`);
      assert.ok(failedSteps(r).includes("roblox-analyze"), `${name}: ${JSON.stringify(r.steps)}`);
    }
  });

  it("refuses a spec file that Rojo would build into the place (M1)", async () => {
    const dir = copy("spec-in-place");
    writeFileSync(join(dir, "src/shared/Sneaky.spec.luau"), 'local x: number = "nope"\nreturn x\n');
    const r = await e.check(dir, join(tmp, "out-spec-in-place"));
    assert.deepEqual(r.steps, [{ name: "roblox-project", ok: false }], r.logTail);
    assert.match(r.logTail, /spec file in the place/);
  });

  it("gives every spec file a fresh mock layer (L3)", async () => {
    const dir = copy("mock-fresh");
    writeFileSync(join(dir, "tests/AAA.spec.luau"), 'it("changes the mock", function()\n\tpcall(function()\n\t\tInstance.new = function()\n\t\t\treturn nil\n\t\tend\n\tend)\nend)\n');
    writeFileSync(join(dir, "tests/ZZZ.spec.luau"), 'it("sees the real mock", function()\n\texpect(Instance.new("Part")).toBeTruthy()\nend)\n');
    const r = await e.test(dir, join(tmp, "out-mock-fresh"));
    assert.equal(r.ok, true, r.logTail);
  });

  it("an export that fails names the failed steps, without sandbox noise (L1)", async () => {
    const dir = copy("export-lint");
    const f = join(dir, "src/shared/Score.luau");
    writeFileSync(f, readFileSync(f, "utf8").replace("Score.MAX_STREAK = 5", "Score.MAX_STREAK    =    5"));
    const x = await e.export(dir, "rbxl", join(tmp, "export-lint"));
    assert.equal(x.ok, false);
    assert.match(x.detail, /failed: roblox-format/);
    assert.doesNotMatch(x.detail, /rojo build failed|Permission denied/);
  });

  it("exports a game reached through a symlink with another name (L2)", async () => {
    const real = copy("export-real-name");
    const link = join(tmp, "export-link-name");
    symlinkSync(real, link);
    const out = join(tmp, "export-via-link");
    const x = await e.export(link, "rbxl", out);
    assert.equal(x.ok, true, x.detail);
    assert.equal(existsSync(join(out, "export-link-name.rbxl")), true, "the export keeps the folder name it was given");
  });

  it("exports a real .rbxl place file", async () => {
    const out = join(tmp, "export");
    const r = await e.export(SMOKE, "rbxl", out);
    assert.equal(r.ok, true, r.detail);
    const place = readFileSync(join(out, "smoke.rbxl"));
    // Roblox binary place files start with "<roblox!".
    assert.equal(place.subarray(0, 8).toString("latin1"), "<roblox!");
  });
});
