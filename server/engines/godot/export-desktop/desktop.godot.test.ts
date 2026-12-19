// T-45: real desktop exports on the pinned Godot (`npm run test:desktop`, the
// desktop-export CI job). Needs GODOT and scripts/ci/install-godot.sh --desktop-templates.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { REPO_ROOT } from "../../../harness/src/checks.ts";
import { godotEngine } from "../adapter.ts";
import { readDesktopManifest, type DesktopManifest } from "./index.ts";

const MARKER = "BP-SERVER-SECRET-7f3a9c";
const ON = process.env.BP_DESKTOP_EXPORT === "1" && !!(process.env.GODOT || process.env.BP_GODOT);
const tmp = mkdtempSync(join(tmpdir(), "bp-desktop-godot-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

describe("desktop export on real Godot (T-45)", { skip: !ON && "set BP_DESKTOP_EXPORT=1 and GODOT" }, () => {
  const out = join(tmp, "out");
  let m: DesktopManifest;

  before(async () => {
    const game = join(tmp, "smoke");
    cpSync(join(REPO_ROOT, "games/smoke"), game, { recursive: true });
    // A party preset that points at a custom template and an outside path: never used.
    // A cached import that is a link to a server file (a running world can write .godot/): never copied, Godot re-imports.
    mkdirSync(join(game, ".godot", "imported"), { recursive: true });
    writeFileSync(join(tmp, "server-secret.txt"), MARKER);
    symlinkSync(join(tmp, "server-secret.txt"), join(game, ".godot", "imported", "icon.png-0000.ctex"));
    writeFileSync(join(game, "export_presets.cfg"), '[preset.0]\nname="Linux"\nplatform="Linux"\nexport_path="/etc/x"\n[preset.0.options]\ncustom_template/release="/etc/passwd"\n');
    const r = await godotEngine().export(game, "desktop", out, { logFile: join(tmp, "export.log") });
    assert.equal(r.ok, true, `${r.detail}\n${existsSync(join(tmp, "export.log")) ? readFileSync(join(tmp, "export.log"), "utf8").slice(-4000) : ""}`);
    m = readDesktopManifest(out)!;
  });

  it("writes desktop.json with every platform", () => {
    assert.ok(m);
    assert.deepEqual(
      m.platforms.map((p) => p.id),
      ["windows", "linux", "macos"],
    );
    assert.equal(m.title, "BuildParty Smoke");
    const mac = m.platforms.find((p) => p.id === "macos")!;
    assert.equal(mac.signed, false);
    assert.match(mac.label, /unsigned/);
  });

  it("leaves a Windows .exe and a Linux executable with the pack embedded", () => {
    const exe = join(out, "windows", "smoke.exe");
    assert.ok(statSync(exe).size > 1_000_000);
    assert.equal(readFileSync(exe).subarray(0, 2).toString("latin1"), "MZ");
    const elf = join(out, "linux", "smoke.x86_64");
    assert.equal(readFileSync(elf).subarray(0, 4).toString("latin1"), "\x7fELF");
    assert.ok(statSync(elf).mode & 0o100, "linux build is executable");
    assert.equal(existsSync(join(out, "linux", "smoke.pck")), false, "the pack is embedded");
  });

  it("ships Godot's licence next to every build", () => {
    for (const p of m.platforms) {
      assert.match(readFileSync(join(out, p.dir, "GODOT-LICENSE.txt"), "utf8"), /Godot Engine contributors/);
      assert.ok(p.files.some((f) => f.path === "GODOT-LICENSE.txt"), p.id);
    }
  });

  it("never packs a file the game's .godot/ cache links to", () => {
    for (const p of m.platforms) assert.equal(readFileSync(join(out, p.zip)).includes(MARKER), false, p.id);
    assert.equal(readFileSync(join(out, "linux", "smoke.x86_64")).includes(MARKER), false);
  });

  it("leaves a universal macOS .app", () => {
    const app = join(out, "macos", "smoke.app");
    assert.ok(existsSync(join(app, "Contents", "Info.plist")));
    assert.ok(existsSync(join(app, "Contents", "MacOS")));
  });

  it("zips each platform with the exec bit kept and the checksums in desktop.json", () => {
    for (const p of m.platforms) {
      const zip = join(out, p.zip);
      assert.equal(statSync(zip).size, p.zipBytes);
      const py = spawnSync("python3", ["-c", "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nfor i in z.infolist(): print(oct(i.external_attr>>16), i.filename)", zip], { encoding: "utf8" });
      assert.equal(py.status, 0, py.stderr);
      if (p.id === "linux") assert.match(py.stdout, /0o100755 smoke\.x86_64/);
      if (p.id === "macos") assert.match(py.stdout, /0o100755 smoke\.app\/Contents\/MacOS\//);
    }
  });

  it("with a file list, copies only those files (a saved version's tracked files)", async () => {
    const game = join(tmp, "listed");
    cpSync(join(REPO_ROOT, "games/smoke"), game, { recursive: true });
    writeFileSync(join(game, "untracked.gd"), `extends Node\nconst S := "${MARKER}-untracked"\n`);
    const files = ["project.godot", "main.tscn", "player.gd"];
    const out2 = join(tmp, "out-listed");
    const r = await godotEngine().desktop(game, out2, { platforms: ["linux"], files, logFile: join(tmp, "listed.log") });
    assert.equal(r.ok, true, r.detail);
    assert.equal(readFileSync(join(out2, "linux", "listed.x86_64")).includes(`${MARKER}-untracked`), false);
  });

  it("the Linux build runs headless for 5 s with no errors", () => {
    const home = join(tmp, "home");
    const r = spawnSync(join(out, "linux", "smoke.x86_64"), ["--headless", "--max-fps", "30", "--quit-after", "150"], { encoding: "utf8", timeout: 60_000, env: { PATH: process.env.PATH ?? "", HOME: home, XDG_DATA_HOME: join(home, "d") } });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const text = `${r.stdout}\n${r.stderr}`;
    const errors = text.split("\n").filter((l) => /(^|\s)(ERROR|SCRIPT ERROR|USER ERROR|Parse Error):/.test(l) && !/resources still in use at exit|ObjectDB instances leaked/.test(l));
    assert.deepEqual(errors, []);
  });
});
