// T-45: SteamPipe layout (dry and real) and upload.sh's skip and run paths.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { layout, PLACEHOLDER, steamIds, vdf, vdfString } from "../steampipe.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const UPLOAD = join(HERE, "..", "upload.sh");
const tmp = mkdtempSync(join(tmpdir(), "bp-steam-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const IDS = { STEAM_APP_ID: "480100", STEAM_DEPOT_WINDOWS: "480101", STEAM_DEPOT_LINUX: "480102", STEAM_DEPOT_MACOS: "480103" };
const SECRET = Buffer.from('"InstallConfigStore" { "ConnectCache" { "abc" "SECRET-TOKEN-123" } }').toString("base64");

/** A desktop export as server/engines/godot/export-desktop leaves it. */
function fakeBuilds(name, title = 'Crate "Doors"\\4') {
  const dir = join(tmp, name);
  mkdirSync(join(dir, "windows"), { recursive: true });
  mkdirSync(join(dir, "linux"), { recursive: true });
  mkdirSync(join(dir, "macos/crate.app/Contents/MacOS"), { recursive: true });
  writeFileSync(join(dir, "windows/crate.exe"), "MZ");
  writeFileSync(join(dir, "linux/crate.x86_64"), "\x7fELF");
  chmodSync(join(dir, "linux/crate.x86_64"), 0o755);
  writeFileSync(join(dir, "macos/crate.app/Contents/MacOS/crate"), "bin");
  const platforms = [
    { id: "windows", label: "Windows", dir: "windows", signed: false },
    { id: "linux", label: "Linux", dir: "linux", signed: false },
    { id: "macos", label: "macOS (unsigned)", dir: "macos", signed: false },
  ];
  writeFileSync(join(dir, "desktop.json"), JSON.stringify({ format: 1, slug: "crate", title, version: "bp-v4", platforms }));
  return dir;
}

describe("VDF writer", () => {
  it("escapes quotes, backslashes and control characters", () => {
    assert.equal(vdfString('a "b" \\c\nd'), '"a \\"b\\" \\\\c d"');
    assert.equal(vdf([["A", [["k", "v"]]]]), '"A"\n{\n\t"k"\t"v"\n}\n');
  });
});

describe("SteamPipe layout (dry)", () => {
  const builds = fakeBuilds("b1");
  const out = join(tmp, "steam1");
  const env = { STEAM_BUILDER_USER: "builder", STEAM_CONFIG_VDF: SECRET };
  const s = layout({ builds, out, env });

  it("is a Preview build with placeholder ids", () => {
    assert.equal(s.preview, true);
    assert.equal(s.placeholders, true);
    assert.equal(s.appId, PLACEHOLDER.app);
    const app = readFileSync(join(out, "scripts/app_build.vdf"), "utf8");
    assert.match(app, /"AppID"\t"1000"/);
    assert.match(app, /"Preview"\t"1"/);
    assert.match(app, /"ContentRoot"\t"\.\.\/content\/"/);
    assert.match(app, /"BuildOutput"\t"\.\.\/output\/"/);
    assert.match(app, /"1001"\t"depot_build_windows\.vdf"/);
    assert.match(app, /"1002"\t"depot_build_linux\.vdf"/);
    assert.match(app, /"1003"\t"depot_build_macos\.vdf"/);
    assert.doesNotMatch(app, /SetLive/);
  });

  it("puts the game's title and version in Desc, with no quote, backslash or brace", () => {
    const app = readFileSync(join(out, "scripts/app_build.vdf"), "utf8");
    assert.ok(app.includes(`"Desc"\t"Crate 'Doors' 4 bp-v4 (BuildParty dry run)"`), app);
    const desc = /"Desc"\t"(.*)"$/m.exec(app)[1];
    assert.doesNotMatch(desc, /["\\{}]/);
  });

  it("writes one depot script and content folder per platform", () => {
    for (const [p, id] of [["windows", "1001"], ["linux", "1002"], ["macos", "1003"]]) {
      const d = readFileSync(join(out, `scripts/depot_build_${p}.vdf`), "utf8");
      assert.match(d, new RegExp(`"DepotID"\\t"${id}"`));
      assert.match(d, new RegExp(`"ContentRoot"\\t"\\.\\./content/${p}/"`));
      assert.match(d, /"LocalPath"\t"\*"/);
      assert.match(d, /"Recursive"\t"1"/);
    }
    assert.ok(existsSync(join(out, "content/windows/crate.exe")));
    assert.ok(existsSync(join(out, "content/macos/crate.app/Contents/MacOS/crate")));
    assert.ok(statSync(join(out, "content/linux/crate.x86_64")).mode & 0o100, "exec bit kept");
    assert.ok(statSync(join(out, "output")).isDirectory());
    const j = JSON.parse(readFileSync(join(out, "layout.json"), "utf8"));
    assert.deepEqual(
      j.depots.map((d) => [d.platform, d.files.map((f) => f.path)]),
      [["windows", ["crate.exe"]], ["linux", ["crate.x86_64"]], ["macos", ["crate.app/Contents/MacOS/crate"]]],
    );
  });

  it("a title with a line break cannot add VDF lines", () => {
    const o = join(tmp, "steam-nl");
    layout({ builds: fakeBuilds("b-nl", 'X\n"AppID"\t"7"\r\u2028'), out: o, env: {} });
    const app = readFileSync(join(o, "scripts/app_build.vdf"), "utf8");
    assert.equal(app.split("\n").filter((l) => /^\s*"AppID"/.test(l)).length, 1, app);
    assert.equal(app.split("\n")[0].startsWith("// T-45"), true);
    assert.equal(app.split("\n")[1], '"AppBuild"');
  });

  it("never writes a credential", () => {
    const all = spawnSync("grep", ["-r", "-l", "-e", "SECRET-TOKEN", "-e", SECRET, "-e", "builder", out], { encoding: "utf8" });
    assert.equal(all.stdout, "", all.stdout);
  });

  it("CLI says DRY", () => {
    const r = spawnSync("node", [join(HERE, "../steampipe.mjs"), "layout", "--builds", builds, "--out", join(tmp, "steam-cli")], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^DRY: SteamPipe layout/);
  });
});

describe("SteamPipe layout (real ids)", () => {
  it("refuses --real without every id", () => {
    assert.throws(() => steamIds(["windows", "linux"], { STEAM_APP_ID: "480100" }, true), /STEAM_DEPOT_WINDOWS, STEAM_DEPOT_LINUX/);
    assert.throws(() => steamIds(["linux"], { STEAM_APP_ID: "12", STEAM_DEPOT_LINUX: "12" }, true), /must all differ/);
    assert.throws(() => steamIds(["linux"], { STEAM_APP_ID: "1e3", STEAM_DEPOT_LINUX: "1001" }, true), /STEAM_APP_ID/);
  });

  it("uses the ids, turns Preview off and sets a beta branch live", () => {
    const out = join(tmp, "steam2");
    const s = layout({ builds: fakeBuilds("b2", "Crate"), out, env: IDS, real: true, setLive: "beta" });
    assert.equal(s.preview, false);
    const app = readFileSync(join(out, "scripts/app_build.vdf"), "utf8");
    assert.match(app, /"AppID"\t"480100"/);
    assert.match(app, /"Preview"\t"0"/);
    assert.match(app, /"SetLive"\t"beta"/);
    assert.match(app, /"480103"\t"depot_build_macos\.vdf"/);
    assert.match(readFileSync(join(out, "scripts/depot_build_linux.vdf"), "utf8"), /"DepotID"\t"480102"/);
  });

  it("refuses the default branch and odd branch names", () => {
    assert.throws(() => layout({ builds: fakeBuilds("b3"), out: join(tmp, "s3"), env: IDS, real: true, setLive: "default" }), /never default/);
    assert.throws(() => layout({ builds: fakeBuilds("b4"), out: join(tmp, "s4"), env: IDS, real: true, setLive: 'x" "Preview' }), /beta branch/);
  });

  it("refuses an export with no desktop.json or a platform folder outside it", () => {
    mkdirSync(join(tmp, "empty"), { recursive: true });
    assert.throws(() => layout({ builds: join(tmp, "empty"), out: join(tmp, "s5") }), /desktop\.json not found/);
    const b = fakeBuilds("b6");
    const m = JSON.parse(readFileSync(join(b, "desktop.json"), "utf8"));
    m.platforms[0].dir = "../../etc";
    writeFileSync(join(b, "desktop.json"), JSON.stringify(m));
    assert.throws(() => layout({ builds: b, out: join(tmp, "s6") }), /bad folder/);
  });
});

describe("upload.sh", () => {
  const builds = fakeBuilds("b-up", "Crate");
  const fake = join(tmp, "fake-steamcmd");
  writeFileSync(fake, `#!/usr/bin/env bash\necho "ARGS $*" > "${tmp}/steamcmd.args"\ncp "$HOME/Steam/config/config.vdf" "${tmp}/steamcmd.config"\necho "HOME $HOME" >> "${tmp}/steamcmd.args"\ncat "\${@: -2:1}" > "${tmp}/steamcmd.app" 2>/dev/null || true\n`);
  chmodSync(fake, 0o755);
  const run = (env, ...args) => spawnSync("bash", [UPLOAD, builds, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, STEAMCMD: fake, ...env } });

  it("skips, exit 0, naming what is missing", () => {
    const r = run({});
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^SKIP: Steam upload off \(no STEAM_APP_ID STEAM_DEPOT_WINDOWS STEAM_DEPOT_LINUX STEAM_DEPOT_MACOS STEAM_BUILDER_USER STEAM_CONFIG_VDF\)/);
    const r2 = run({ ...IDS, STEAM_BUILDER_USER: "builder" });
    assert.match(r2.stdout, /^SKIP: .*\(no STEAM_CONFIG_VDF\)/);
    assert.equal(existsSync(join(tmp, "steamcmd.args")), false, "steamcmd never ran");
  });

  it("with everything set, runs steamcmd +login <user> +run_app_build with the login token in a private home that is then deleted", () => {
    const r = run({ ...IDS, STEAM_BUILDER_USER: "bp_builder", STEAM_CONFIG_VDF: SECRET });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const args = readFileSync(join(tmp, "steamcmd.args"), "utf8");
    assert.match(args, /^ARGS \+login bp_builder \+run_app_build \S+\/steam\/scripts\/app_build\.vdf \+quit$/m);
    const home = /^HOME (.+)$/m.exec(args)[1];
    assert.equal(existsSync(home), false, "the private home is removed");
    assert.match(readFileSync(join(tmp, "steamcmd.config"), "utf8"), /SECRET-TOKEN-123/);
    assert.match(readFileSync(join(tmp, "steamcmd.app"), "utf8"), /"Preview"\t"0"/);
    assert.doesNotMatch(r.stdout + r.stderr, /SECRET-TOKEN/);
  });

  it("--preview keeps Preview on even with every id", () => {
    const r = run({ ...IDS, STEAM_BUILDER_USER: "bp_builder", STEAM_CONFIG_VDF: SECRET }, "--preview");
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(join(tmp, "steamcmd.app"), "utf8"), /"Preview"\t"1"/);
  });

  it("refuses a bad account name or token", () => {
    assert.match(run({ ...IDS, STEAM_BUILDER_USER: "a b; rm", STEAM_CONFIG_VDF: SECRET }).stderr, /not a Steam account name/);
    assert.match(run({ ...IDS, STEAM_BUILDER_USER: "bp_builder", STEAM_CONFIG_VDF: "!!!" }).stderr, /not base64/);
  });
});
