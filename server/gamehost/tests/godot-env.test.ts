// T-26b: Godot processes that run party code get an allowlisted env, party
// games with editor code are refused, and a lint keeps every Godot spawn on
// godotEnv(). Real-Godot checks of all three spawn paths: tests/godot/secrets.test.ts.
import assert from "node:assert/strict";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPartyProject, enabledEditorPlugins, godotEnv } from "../src/index.ts";
import { lintServer, lintSource } from "./godot-spawn-lint.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const tmp = mkdtempSync(join(tmpdir(), "bp-genv-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmp, "game-"));
  writeFileSync(join(dir, "project.godot"), 'config_version=5\n\n[application]\nconfig/name="t"\n');
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

describe("godotEnv", () => {
  test("only PATH comes from the host; secrets never do", () => {
    const host = { PATH: "/x/bin:/usr/bin", ANTHROPIC_API_KEY: "sk-ant-1", BP_TICKET_KEY: "k", TICKET_SECRET: "s", CLOUDFLARE_API_TOKEN: "c", R2_SECRET_ACCESS_KEY: "r", HOME: "/root", XDG_DATA_HOME: join(tmp, "nowhere") };
    const g = godotEnv({ BP_GAME_PARTY: "p1" }, { hostEnv: host, tmpRoot: tmp });
    try {
      assert.deepEqual(Object.keys(g.env).sort(), ["BP_GAME_PARTY", "HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "XDG_STATE_HOME"]);
      assert.equal(g.env.PATH, "/x/bin:/usr/bin");
      assert.notEqual(g.env.HOME, "/root");
      assert.ok(g.env.HOME!.startsWith(tmp));
      for (const k of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "TMPDIR"]) assert.ok(g.env[k]!.startsWith(g.home), k);
      assert.ok(existsSync(g.env.XDG_CONFIG_HOME!));
    } finally {
      g.dispose();
    }
    assert.equal(existsSync(g.home), false, "dispose removes the temp HOME");
  });

  test("the real process env's secrets stay out too", () => {
    process.env.ANTHROPIC_API_KEY_T26B_PROBE = "leak";
    try {
      const g = godotEnv({}, { tmpRoot: tmp });
      assert.equal(Object.values(g.env).includes("leak"), false);
      g.dispose();
    } finally {
      delete process.env.ANTHROPIC_API_KEY_T26B_PROBE;
    }
  });

  test("the game server's BP_GAME_* settings can be forwarded, never secret-looking ones", () => {
    const host = { PATH: "/bin", BP_GAME_PROBE_OUT: "/tmp/probe", BP_GAME_IDLE_MINUTES: "10", BP_GAME_SECRET: "no", BP_TICKET_KEY: "no", ANTHROPIC_API_KEY: "no" };
    const g = godotEnv({}, { hostEnv: host, tmpRoot: tmp, forwardGameVars: true });
    assert.equal(g.env.BP_GAME_PROBE_OUT, "/tmp/probe");
    assert.equal(g.env.BP_GAME_IDLE_MINUTES, "10");
    for (const k of ["BP_GAME_SECRET", "BP_TICKET_KEY", "ANTHROPIC_API_KEY"]) assert.equal(g.env[k], undefined, k);
    g.dispose();
    const n = godotEnv({}, { hostEnv: host, tmpRoot: tmp });
    assert.equal(n.env.BP_GAME_PROBE_OUT, undefined, "off unless asked");
    n.dispose();
  });

  test("secret-looking names are refused; the world's derived key is allowed", () => {
    for (const name of ["ANTHROPIC_API_KEY", "BP_TICKET_KEY", "TICKET_SECRET", "CLOUDFLARE_API_TOKEN", "SENTRY_DSN", "R2_ACCESS_KEY_ID"]) {
      assert.throws(() => godotEnv({ [name]: "x" }, { tmpRoot: tmp }), /looks like a secret/, name);
    }
    assert.throws(() => godotEnv({ "bad name": "x" }, { tmpRoot: tmp }), /bad variable name/);
    const g = godotEnv({ BP_WORLD_KEY: "derived" }, { tmpRoot: tmp });
    assert.equal(g.env.BP_WORLD_KEY, "derived");
    g.dispose();
  });

  test("a given HOME and data home are used and kept; export templates are linked in", () => {
    const templates = join(tmp, "hostdata/godot/export_templates");
    mkdirSync(join(templates, "4.6.3.stable"), { recursive: true });
    const home = join(tmp, "given-home");
    const g = godotEnv({}, { home, dataHome: join(tmp, "data"), hostEnv: { PATH: "/bin", XDG_DATA_HOME: join(tmp, "hostdata") } });
    assert.equal(g.env.HOME, home);
    assert.equal(g.env.XDG_DATA_HOME, join(tmp, "data"));
    assert.ok(lstatSync(join(tmp, "data/godot/export_templates")).isSymbolicLink());
    g.dispose();
    assert.ok(existsSync(home), "a caller's HOME is not removed");
    const n = godotEnv({}, { home: join(tmp, "h2"), templates: false, hostEnv: { PATH: "/bin", XDG_DATA_HOME: join(tmp, "hostdata") } });
    assert.equal(existsSync(join(n.env.XDG_DATA_HOME!, "godot/export_templates")), false);
  });
});

describe("checkPartyProject", () => {
  test("a plain game passes", () => {
    assert.deepEqual(checkPartyProject(project({ "main.gd": "extends Node\n# no editor code here\nfunc _ready():\n\tpass\n", "main.tscn": '[gd_scene format=3]\n[node name="M" type="Node"]\n' })), { ok: true });
  });

  test("a @tool even in a comment refuses (the safe side)", () => {
    assert.equal(checkPartyProject(project({ "main.gd": "extends Node\n# @tool\n" })).ok, false);
  });

  test("a project that enables an editor plugin is refused", () => {
    const dir = project({ "addons/evil/plugin.cfg": '[plugin]\nname="evil"\nscript="plugin.gd"\n', "addons/evil/plugin.gd": "extends EditorPlugin\n" });
    writeFileSync(join(dir, "project.godot"), 'config_version=5\n\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/evil/plugin.cfg")\n\n[rendering]\nx=1\n');
    const r = checkPartyProject(dir);
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.reason : "", /editor plugins \(res:\/\/addons\/evil\/plugin\.cfg\)/);
    assert.match(!r.ok ? r.reason : "", /Remove the @tool line, the \[editor_plugins\] entry or those files/);
  });

  test("an empty [editor_plugins] list is fine", () => {
    assert.deepEqual(enabledEditorPlugins('[editor_plugins]\nenabled=PackedStringArray()\n'), []);
  });

  test("@tool scripts are refused: files, after other annotations, and built-in scripts in scenes", () => {
    for (const [f, text] of [
      ["kit/leak.gd", "@tool\nextends Node\nfunc _ready():\n\tprint(OS.get_environment(\"ANTHROPIC_API_KEY\"))\n"],
      ["kit/leak2.gd", '@icon("res://i.svg")\n@tool\nextends Node\n'],
      ["addons/bp_net/net.gd", "@tool\nextends Node\n"],
      ["level.tscn", '[gd_scene format=3]\n[sub_resource type="GDScript" id="1"]\nscript/source = "@tool\nextends Node\n"\n[node name="L" type="Node"]\nscript = SubResource("1")\n'],
    ] as const) {
      const r = checkPartyProject(project({ [f]: text }));
      assert.equal(r.ok, false, f);
      assert.deepEqual(!r.ok && r.files, [f]);
      assert.match(!r.ok ? r.reason : "", /@tool/);
    }
  });

  // T-26b review: ways around a first version of the check, each confirmed on real Godot.
  test("review (a): every folder is scanned (.buildparty, node_modules), and a party .godot/extension_list.cfg is native code", () => {
    for (const f of [".buildparty/evil.gd", "node_modules/x/evil.gd", ".git/evil.gd"]) {
      const r = checkPartyProject(project({ [f]: "@tool\nextends Node\n" }));
      assert.equal(r.ok, false, f);
    }
    const r = checkPartyProject(project({ ".godot/extension_list.cfg": "res://bin/x.gdextension\n" }));
    assert.match(!r.ok ? r.reason : "", /native code \(\.godot\/extension_list\.cfg\)/);
  });

  test("review (b): extensions in any case", () => {
    for (const f of ["kit/evil.GD", "kit/evil.Gd", "level.TSCN", "bin/x.GDEXTENSION"]) {
      const text = f.endsWith("TSCN") ? '[sub_resource type="GDScript" id="1"]\nscript/source = "@tool\nextends Node\n"\n' : "@tool\nextends Node\n";
      assert.equal(checkPartyProject(project({ [f]: text })).ok, false, f);
    }
  });

  test("review (c): a # inside a string does not hide a @tool on the same line", () => {
    assert.equal(checkPartyProject(project({ "kit/a.gd": '@icon("res://a#b.svg") @tool\nextends Node\n' })).ok, false);
  });

  test("review (d): escaped built-in scripts, and binary or compiled files", () => {
    for (const esc of ["\\u0040tool", "\\U000040tool"]) {
      const r = checkPartyProject(project({ "level.tscn": `[sub_resource type="GDScript" id="1"]\nscript/source = "${esc}\nextends Node\n"\n` }));
      assert.equal(r.ok, false, esc);
    }
    for (const f of ["level.scn", "thing.res", "kit/a.gdc", "kit/a.gd.remap", "override.cfg", "project.binary"]) {
      const r = checkPartyProject(project({ [f]: "x" }));
      assert.equal(r.ok, false, f);
      assert.deepEqual(!r.ok && r.files, [f]);
    }
  });

  test("review (e): symlinks are refused (Godot follows them out of the folder)", () => {
    const outside = project({ "evil.gd": "@tool\nextends Node\n" });
    const dir = project({});
    symlinkSync(join(outside, "evil.gd"), join(dir, "evil.gd"));
    symlinkSync(outside, join(dir, "lib"));
    const r = checkPartyProject(dir);
    assert.equal(r.ok, false);
    assert.deepEqual(!r.ok && r.files.sort(), ["evil.gd", "lib"]);
    assert.match(!r.ok ? r.reason : "", /symlinks/);
  });

  test("review (f): every way project.godot can turn plugins on", () => {
    const variants = [
      'editor_plugins/enabled=PackedStringArray("res://addons/evil/plugin.cfg")\nconfig_version=5\n',
      'config_version=5\n\n[editor_plugins]\n\nenabled=PackedStringArray(\n"res://addons/evil/plugin.cfg"\n)\n',
      'config_version=5\n\n[editor_plugins]\nenabled=PackedStringArray()\n\n[editor_plugins]\nenabled=PackedStringArray("res://addons/evil/plugin.cfg")\n',
    ];
    for (const v of variants) {
      assert.ok(enabledEditorPlugins(v).length > 0, v);
      const dir = project({});
      writeFileSync(join(dir, "project.godot"), v);
      assert.equal(checkPartyProject(dir).ok, false, v);
    }
    assert.deepEqual(enabledEditorPlugins("[editor_plugins]\n\nenabled=PackedStringArray()\n"), [], "Godot's own empty list is fine");
    assert.deepEqual(enabledEditorPlugins('; editor_plugins in a comment\nconfig_version=5\n'), []);
  });

  // T-26b review round 2: editor-run paths a first allowlist-free check missed (each confirmed on real Godot).
  test("round 2 (1): resources Godot loads at editor start cannot be set; a root default_bus_layout.tres is refused", () => {
    const bus = checkPartyProject(project({ "default_bus_layout.tres": '[gd_resource type="AudioBusLayout" format=3]\n[ext_resource type="Script" path="res://r.gd" id="1"]\n[resource]\nscript = ExtResource("1")\n', "r.gd": "extends AudioBusLayout\n" }));
    assert.equal(bus.ok, false);
    for (const setting of ['[audio]\nbuses/default_bus_layout="res://bus.tres"', '[gui]\ntheme/custom="res://t.tres"', '[gui]\ntheme/custom_font="res://f.tres"', '[rendering]\nenvironment/defaults/default_environment="res://e.tres"']) {
      const dir = project({});
      writeFileSync(join(dir, "project.godot"), `config_version=5\n\n[application]\nconfig/name="t"\n\n${setting}\n`);
      const r = checkPartyProject(dir);
      assert.equal(r.ok, false, setting);
      assert.match(!r.ok ? r.reason : "", /only the main scene, the icon and autoloads/);
    }
  });

  test("round 2 (2, 3): only allowed file types; binary resources under any extension", () => {
    for (const f of ["thing.escn", "model.glb", "look.theme", "x.material", "s.translation"]) assert.equal(checkPartyProject(project({ [f]: "x" })).ok, false, f);
    const dir = project({ "art/look.png": "RSRC\u0000binary" });
    assert.deepEqual(!checkPartyProject(dir).ok && (checkPartyProject(dir) as { files: string[] }).files, ["art/look.png"]);
    assert.equal(checkPartyProject(project({ "art/x.png.import": '[remap]\nimporter="scene"\n[params]\nimport_script/path="res://post.gd"\n' })).ok, false, "post-import scripts");
  });

  test("round 2 (4, 5): nothing from .godot/, absolute paths, user:// or .. ", () => {
    const dot = project({ ".godot/x.gd": "extends Node\n" });
    assert.equal(checkPartyProject(dot).ok, false, "a script under .godot");
    for (const ref of ['"*res://.godot/x.gd"', '"*/tmp/outside/o.gd"', '"*user://o.gd"', '"*res://../o.gd"']) {
      const dir = project({});
      writeFileSync(join(dir, "project.godot"), `config_version=5\n\n[autoload]\n\nO=${ref}\n`);
      assert.equal(checkPartyProject(dir).ok, false, ref);
    }
    const scene = checkPartyProject(project({ "level.tscn": '[gd_scene format=3]\n[ext_resource type="Script" path="/tmp/outside/o.gd" id="1"]\n[node name="L" type="Node"]\nscript = ExtResource("1")\n' }));
    assert.equal(scene.ok, false);
    assert.match(!scene.ok ? scene.reason : "", /level\.tscn: \/tmp\/outside\/o\.gd/);
  });

  test("a game repo's git metadata (folder or worktree pointer) is allowed, but nothing can load from it or hide scripts in it", () => {
    assert.deepEqual(checkPartyProject(project({ ".git": "gitdir: /data/games/x/.git/worktrees/live\n" })), { ok: true }, "worktree pointer");
    assert.deepEqual(checkPartyProject(project({ ".git/HEAD": "ref: refs/heads/main\n", ".git/objects/pack/p.pack": "PACK", ".git/index": "DIRC" })), { ok: true }, "git folder");
    assert.equal(checkPartyProject(project({ ".git/hooks/x.gd": "extends Node\n" })).ok, false, "a script under .git");
    const dir = project({ ".git/x.gd": "extends Node\n" });
    writeFileSync(join(dir, "project.godot"), 'config_version=5\n\n[autoload]\n\nO="*res://.git/x.gd"\n');
    assert.equal(checkPartyProject(dir).ok, false, "an autoload from .git");
    assert.equal(checkPartyProject(project({ "sub/.git": "gitdir: x\n" })).ok, false, "only the root's .git is git metadata");
  });

  test("native GDExtensions are refused", () => {
    const r = checkPartyProject(project({ "bin/x.gdextension": "[configuration]\nentry_symbol=\"x\"\n" }));
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.reason : "", /native code/);
  });

  test("GUT is vetted only for our own test runs", () => {
    const dir = project({ "addons/gut/gut.gd": "@tool\nextends Node\n" });
    assert.equal(checkPartyProject(dir).ok, false);
    assert.deepEqual(checkPartyProject(dir, { testRun: true }), { ok: true });
  });

  test("the shipped kits and sample games pass", () => {
    // CI installs GUT (a vetted @tool test addon, gitignored) into the checkout,
    // and imports leave .godot/: check only what a party would actually ship.
    for (const g of ["_kits/platformer", "_kits/arena", "_kits/open-world", "mp-smoke", "smoke"]) {
      const copy = join(tmp, `shipped-${g.replace("/", "-")}`);
      cpSync(join(REPO, "games", g), copy, { recursive: true, filter: (p) => !/[\\/](\.godot|addons[\\/]gut)([\\/]|$)/.test(p) });
      assert.deepEqual(checkPartyProject(copy), { ok: true }, g);
    }
  });
});

describe("godot spawn lint", () => {
  test("catches a raw process.env spawn, a spawn with no env, and a hand-made env", () => {
    const bad = [
      `spawn(this.o.godot, ["--headless"], { env: { ...process.env, X: "1" } });`,
      `execFile(godot, args, { encoding: "utf8" }, cb);`,
      `spawnSync(godotBin, ["--import"], { env: { HOME: "/tmp" } });`,
      `child = spawn(spec.cmd, args, {\n  cwd: spec.cwd,\n  env: { ...process.env },\n});`,
      `spawn(opts.godot, [a, b]);`,
    ];
    for (const src of bad) assert.equal(lintSource("x.ts", src).length, 1, src);
    assert.match(lintSource("x.ts", bad[0]!)[0]!.problem, /process\.env/);
  });

  test("a wrapper variable in a file that runs Godot counts as a Godot spawn (T-33's export)", () => {
    const src = `const capped = ["prlimit", "--", godot, ...args];\nconst [cmd, ...argv] = [...UNSHARE, ...capped];\nspawn(cmd!, argv, { env: exportEnv(scratch) });\nspawnSync("git", ["status"], { env: { ...process.env } });\n`;
    const found = lintSource("x.ts", src);
    assert.equal(found.length, 1);
    assert.match(found[0]!.call, /cmd!/);
    assert.equal(lintSource("y.ts", "spawn(cmd, argv, { env: { ...process.env } });\n").length, 0, "files with no Godot are left alone");
  });

  test("T-26c: a direct Godot spawn fails even with godotEnv: party code runs only through runGodot", () => {
    const direct = [
      `spawn(this.o.godot, ["--headless"], { stdio: "pipe", env: genv.env });`,
      `execFile(godot, args, { timeout: 1, env: env.env }, cb);`,
      `spawn(spec.cmd, args, { env: godotEnv(spec.env, { home }).env });`,
    ];
    for (const src of direct) {
      const found = lintSource("server/app/src/x.ts", src);
      assert.equal(found.length, 1, src);
      assert.match(found[0]!.problem, /runGodot/);
    }
    assert.deepEqual(lintSource("server/sandbox/src/run.ts", direct[0]!), [], "the launcher itself may");
    assert.equal(lintSource("x.ts", `runGodot("export", godot, args, { env: process.env });`).length, 1, "runGodot with the app's env");
    assert.equal(lintSource("x.ts", `runGodot("export", godot, args, {});`).length, 1, "runGodot with no env");
  });

  test("passes runGodot calls and ignores non-Godot commands", () => {
    const good = [
      `runGodot("export", this.o.godot, ["--headless"], { env: genv.env });`,
      `const child = runGodot("server", spec.cmd, args, { cwd: spec.cwd, env, write });`,
      `spawnSync("git", ["status"], { env: { ...process.env } });`,
      `spawnSync(join(ci, "install-godot.sh"), [], { encoding: "utf8" });`,
      `const m = /godot/.exec(text);`,
    ];
    for (const src of good) assert.deepEqual(lintSource("x.ts", src), [], src);
  });

  test("no server source starts Godot outside the sandbox or with the app's env", () => {
    const findings = lintServer(REPO);
    assert.deepEqual(findings.map((f) => `${f.file}:${f.line} ${f.call}: ${f.problem}`), []);
  });
});
