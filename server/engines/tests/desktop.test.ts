// T-45: desktop export presets, the zip writer and the exporter's refusals
// (no Godot needed). The real exports are godot/export-desktop/desktop.godot.test.ts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../../harness/src/checks.ts";
import { godotEngine } from "../godot/adapter.ts";
import {
  bundleId,
  DESKTOP_EXCLUDED,
  DESKTOP_PLATFORMS,
  DESKTOP_TEMPLATES,
  enableEtc2Astc,
  cleanTitle,
  gameSoulTitle,
  godotSteamSetting,
  godotVersion,
  missingDesktopTemplates,
  PLATFORM_INFO,
  projectTitle,
  safeName,
  serverDesktopPresets,
  withProjectTitle,
  writeZip,
} from "../godot/export-desktop/index.ts";

const tmp = mkdtempSync(join(tmpdir(), "bp-desktop-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Sections of an export_presets.cfg as name -> key -> raw value. */
function sections(cfg: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let cur: Map<string, string> | undefined;
  for (const line of cfg.split("\n")) {
    const h = /^\[(.+)\]$/.exec(line);
    if (h) out.set(h[1]!, (cur = new Map()));
    else if (cur && line.includes("=") && !line.startsWith(";")) cur.set(line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1));
  }
  return out;
}

describe("desktop presets (T-45)", () => {
  const cfg = serverDesktopPresets("crate-doors");
  const s = sections(cfg);

  it("has Windows, Linux and macOS presets on stock templates", () => {
    assert.deepEqual([...DESKTOP_PLATFORMS], ["windows", "linux", "macos"]);
    assert.equal(s.get("preset.0")!.get("name"), '"Windows Desktop"');
    assert.equal(s.get("preset.1")!.get("name"), '"Linux"');
    assert.equal(s.get("preset.2")!.get("name"), '"macOS"');
    for (let i = 0; i < 3; i++) {
      const o = s.get(`preset.${i}.options`)!;
      assert.equal(o.get("custom_template/debug"), '""');
      assert.equal(o.get("custom_template/release"), '""');
      assert.equal(s.get(`preset.${i}`)!.get("export_path"), '""');
      assert.equal(s.get(`preset.${i}`)!.get("encrypt_pck"), "false");
    }
  });

  it("excludes the party's private files and test addons from every build", () => {
    for (let i = 0; i < 3; i++) {
      const ex = s.get(`preset.${i}`)!.get("exclude_filter")!;
      for (const p of [".buildparty/*", "addons/gut/*", "addons/buildparty_ci/*", "tests/*"]) assert.ok(ex.includes(p), `${i}: ${p}`);
    }
    assert.ok(DESKTOP_EXCLUDED.includes(".buildparty/*"));
  });

  it("Windows and Linux are x86_64 with the pack embedded; Windows is unsigned with no rcedit", () => {
    const w = s.get("preset.0.options")!;
    const l = s.get("preset.1.options")!;
    assert.equal(w.get("binary_format/architecture"), '"x86_64"');
    assert.equal(l.get("binary_format/architecture"), '"x86_64"');
    assert.equal(w.get("binary_format/embed_pck"), "true");
    assert.equal(l.get("binary_format/embed_pck"), "true");
    assert.equal(w.get("codesign/enable"), "false");
    assert.equal(w.get("application/modify_resources"), "false");
  });

  it("macOS is universal, ad-hoc signed only, not notarized, labelled unsigned", () => {
    const m = s.get("preset.2.options")!;
    assert.equal(m.get("binary_format/architecture"), '"universal"');
    assert.equal(m.get("codesign/codesign"), "1");
    assert.equal(m.get("notarization/notarization"), "0");
    assert.equal(m.get("application/bundle_identifier"), '"games.buildparty.crate-doors"');
    assert.equal(PLATFORM_INFO.macos.signed, false);
    assert.match(PLATFORM_INFO.macos.label, /unsigned/i);
    assert.ok(PLATFORM_INFO.macos.note);
  });

  it("writes only the platforms asked for, numbered from 0", () => {
    const one = sections(serverDesktopPresets("x", ["linux"]));
    assert.equal(one.get("preset.0")!.get("name"), '"Linux"');
    assert.equal(one.has("preset.1"), false);
  });

  it("makes safe file names and bundle ids from any title", () => {
    assert.equal(safeName("crate-doors-4"), "crate-doors-4");
    assert.equal(safeName("../../etc/passwd"), "etc-passwd");
    assert.equal(safeName("Café: \"Run\" !"), "Cafe-Run");
    assert.equal(safeName("..."), "game");
    assert.equal(safeName("x".repeat(200)).length, 60);
    assert.equal(bundleId("My_Game"), "games.buildparty.my-game");
  });

  it("turns on ETC2/ASTC import in a copy's project.godot (macOS universal needs it)", () => {
    const withRendering = enableEtc2Astc('[application]\nconfig/name="A"\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\ntextures/vram_compression/import_etc2_astc=false\n');
    assert.equal(withRendering.match(/import_etc2_astc/g)!.length, 1);
    assert.match(withRendering, /\[rendering\]\ntextures\/vram_compression\/import_etc2_astc=true/);
    assert.match(withRendering, /renderer\/rendering_method/);
    const without = enableEtc2Astc('[application]\nconfig/name="A"\n');
    assert.match(without, /\[rendering\]\n\ntextures\/vram_compression\/import_etc2_astc=true/);
  });

  it("reads the game's title from project.godot", () => {
    assert.equal(projectTitle(readFileSync(join(REPO_ROOT, "games/smoke/project.godot"), "utf8"), "smoke"), "BuildParty Smoke");
    assert.equal(projectTitle('[application]\nconfig/name="Say \\"hi\\""\n', "x"), 'Say "hi"');
    assert.equal(projectTitle("[display]\n", "fallback"), "fallback");
  });
});

describe("desktop zip writer (T-45)", () => {
  it("round-trips files and keeps the exec bit", async () => {
    const root = join(tmp, "zipme");
    mkdirSync(join(root, "Game.app/Contents/MacOS"), { recursive: true });
    writeFileSync(join(root, "game.x86_64"), Buffer.alloc(100_000, 7));
    chmodSync(join(root, "game.x86_64"), 0o755);
    writeFileSync(join(root, "Game.app/Contents/MacOS/Game"), "bin");
    chmodSync(join(root, "Game.app/Contents/MacOS/Game"), 0o755);
    writeFileSync(join(root, "readme.txt"), "héllo\n");
    const zip = join(tmp, "out.zip");
    const entries = await writeZip(root, zip);
    assert.deepEqual(
      entries.map((e) => e.path),
      ["Game.app/", "Game.app/Contents/", "Game.app/Contents/MacOS/", "Game.app/Contents/MacOS/Game", "game.x86_64", "readme.txt"],
    );
    // Python's zipfile is an independent reader: names, contents (CRC checked) and Unix modes.
    const py = spawnSync(
      "python3",
      [
        "-c",
        "import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1])\nz.testzip()\nprint(json.dumps({i.filename:[oct(i.external_attr>>16), len(z.read(i))] for i in z.infolist()}))",
        zip,
      ],
      { encoding: "utf8" },
    );
    assert.equal(py.status, 0, py.stderr);
    const got = JSON.parse(py.stdout) as Record<string, [string, number]>;
    assert.equal(got["game.x86_64"]![0], "0o100755");
    assert.equal(got["game.x86_64"]![1], 100_000);
    assert.equal(got["Game.app/Contents/MacOS/Game"]![0], "0o100755");
    assert.equal(got["readme.txt"]![0], "0o100644");
    assert.equal(got["Game.app/"]![0], "0o40755");
  });

  it("refuses links and never overwrites a file", async () => {
    const root = join(tmp, "linky");
    mkdirSync(root, { recursive: true });
    symlinkSync("/etc/passwd", join(root, "passwd"));
    await assert.rejects(writeZip(root, join(tmp, "linky.zip")), /is a link/);
    const root2 = join(tmp, "plain");
    mkdirSync(root2, { recursive: true });
    writeFileSync(join(root2, "a"), "a");
    writeFileSync(join(tmp, "exists.zip"), "keep");
    await assert.rejects(writeZip(root2, join(tmp, "exists.zip")), /EEXIST/);
    assert.equal(readFileSync(join(tmp, "exists.zip"), "utf8"), "keep");
  });
});

describe("desktop exporter refusals (T-45)", () => {
  /** A host environment whose template folder has (empty) desktop templates, so the refusals after that check run. */
  const fakeTemplates = () => {
    const data = join(tmp, "data");
    const dir = join(data, "godot/export_templates", `${godotVersion()}.stable`);
    mkdirSync(dir, { recursive: true });
    for (const f of Object.values(DESKTOP_TEMPLATES)) writeFileSync(join(dir, f), "");
    return { ...process.env, XDG_DATA_HOME: data };
  };

  it("the Godot adapter lists desktop as an export target", () => {
    assert.ok((godotEngine({ optional: true }).exportTargets as readonly string[]).includes("desktop"));
  });

  it("says which templates are missing", () => {
    const empty = { ...process.env, XDG_DATA_HOME: join(tmp, "no-data") };
    assert.deepEqual(missingDesktopTemplates(["linux", "macos"], empty), ["linux_release.x86_64", "macos.zip"]);
    assert.deepEqual(missingDesktopTemplates(DESKTOP_PLATFORMS, fakeTemplates()), []);
  });

  it("GodotSteam is off unless BP_GODOTSTEAM=1, and on needs the server's vetted copy", () => {
    assert.deepEqual(godotSteamSetting({}), { on: false });
    assert.match((godotSteamSetting({ BP_GODOTSTEAM: "1" }) as { problem: string }).problem, /godotsteam\.gdextension/);
    const dir = join(tmp, "gs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "godotsteam.gdextension"), "");
    assert.deepEqual(godotSteamSetting({ BP_GODOTSTEAM: "1", BP_GODOTSTEAM_DIR: dir }), { on: true, dir });
  });

  // These fail before Godot starts, so a path that does not exist stands in for the binary.
  it("refuses without the desktop templates", async () => {
    const { exportDesktop } = await import("../godot/export-desktop/index.ts");
    const r = await exportDesktop("/nonexistent/godot", join(REPO_ROOT, "games/smoke"), join(tmp, "out-nt"), { env: { ...process.env, XDG_DATA_HOME: join(tmp, "no-data") } });
    assert.equal(r.ok, false);
    assert.match(r.detail, /no Godot export templates for windows_release_x86_64\.exe, linux_release\.x86_64, macos\.zip/);
  });

  it("refuses an unknown platform", async () => {
    const { exportDesktop } = await import("../godot/export-desktop/index.ts");
    const r = await exportDesktop("/nonexistent/godot", join(REPO_ROOT, "games/smoke"), join(tmp, "out-bad"), { platforms: ["amiga" as never] });
    assert.equal(r.ok, false);
    assert.match(r.detail, /not amiga/);
  });

  it("refuses a game with a link anywhere (outside .godot/, which is never copied)", async () => {
    const { exportDesktop } = await import("../godot/export-desktop/index.ts");
    const game = join(tmp, "link-game");
    cpSync(join(REPO_ROOT, "games/smoke"), game, { recursive: true });
    mkdirSync(join(game, "art"), { recursive: true });
    symlinkSync("/etc/hostname", join(game, "art", "logo.png"));
    const r = await exportDesktop("/nonexistent/godot", game, join(tmp, "out-link"), { env: fakeTemplates(), logFile: join(tmp, "link.log") });
    assert.equal(r.ok, false);
    assert.match(r.detail, /links \(art\/logo\.png\)/);
  });

  it("refuses a project with an editor plugin or @tool script before Godot opens it, and keeps nothing", async () => {
    const { exportDesktop } = await import("../godot/export-desktop/index.ts");
    const game = join(tmp, "tool-game");
    cpSync(join(REPO_ROOT, "games/smoke"), game, { recursive: true });
    writeFileSync(join(game, "evil.gd"), "@tool\nextends Node\n");
    const out = join(tmp, "out-tool");
    const r = await exportDesktop("/nonexistent/godot", game, out, { env: fakeTemplates(), logFile: join(tmp, "tool.log") });
    assert.equal(r.ok, false);
    assert.match(r.detail, /tool/i);
    assert.match(readFileSync(join(tmp, "tool.log"), "utf8"), /tool/i);
    assert.throws(() => readFileSync(join(out, "desktop.json")));
  });
});

// T-46 (found by the M5 e2e): a party game's project.godot keeps its kit's config/name, so every
// desktop build and Steam Desc was called "BuildParty kit: platformer". The game's own name wins.
describe("desktop builds carry the game's name, not the kit's (T-46)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "bp-desktop-title-"));
  after(() => rmSync(tmp, { recursive: true, force: true }));

  it("reads the GameSoul title from .buildparty/ or an export's recipe/, never through a link", () => {
    const a = join(tmp, "a");
    mkdirSync(join(a, ".buildparty"), { recursive: true });
    writeFileSync(join(a, ".buildparty/GameSoul.md"), "# Rooftop Relay\n\n**Pitch:** pass the baton\n");
    assert.equal(gameSoulTitle(a), "Rooftop Relay");
    const b = join(tmp, "b");
    mkdirSync(join(b, "recipe"), { recursive: true });
    writeFileSync(join(b, "recipe/GameSoul.md"), "intro\n#  Glow Garden \u0007\n");
    assert.equal(gameSoulTitle(b), "Glow Garden");
    const c = join(tmp, "c");
    mkdirSync(join(c, ".buildparty"), { recursive: true });
    writeFileSync(join(tmp, "outside.md"), "# Not the game\n");
    symlinkSync(join(tmp, "outside.md"), join(c, ".buildparty/GameSoul.md"));
    assert.equal(gameSoulTitle(c), undefined);
    // A linked folder (review of PR 138): recipe/ pointing at another game's private folder.
    const other = join(tmp, "other-game");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "GameSoul.md"), "# Secret Other Game\n");
    const d = join(tmp, "d");
    mkdirSync(d, { recursive: true });
    symlinkSync(other, join(d, "recipe"));
    symlinkSync(other, join(d, ".buildparty"));
    assert.equal(gameSoulTitle(d), undefined);
    assert.equal(gameSoulTitle(join(tmp, "missing")), undefined);
  });

  it("sets config/name in [application], quoting it as Godot reads it", () => {
    const kit = '[application]\n\nconfig/name="BuildParty kit: platformer"\nrun/main_scene="res://main.tscn"\n';
    const out = withProjectTitle(kit, 'Say "hi"');
    assert.equal(projectTitle(out, "x"), 'Say "hi"');
    assert.ok(out.includes('run/main_scene="res://main.tscn"'));
    assert.equal(projectTitle(withProjectTitle("[rendering]\nx=1\n", "Solo"), "x"), "Solo");
    assert.equal(projectTitle(withProjectTitle("[application]\nrun/main_scene=\"a\"\n", "Added"), "x"), "Added");
  });

  it("cuts a long title by characters, never through an emoji, so project.godot stays valid", () => {
    const t = cleanTitle("a".repeat(119) + "\u{1F680}\u{1F680}");
    assert.equal(Array.from(t).length, 120);
    assert.ok(t.endsWith("\u{1F680}"));
    assert.ok(!/[\ud800-\udfff]/.test(t.replace(/\u{1F680}/gu, "")), "no lone surrogate");
    assert.ok(!withProjectTitle("[application]\n", t).includes("\\ud"), "no escaped half pair in project.godot");
  });

});
