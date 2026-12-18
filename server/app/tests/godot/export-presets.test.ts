// T-26d acceptance, on real Godot (spot-check of PR 67/68, findings 1, 2, 6):
//   1. zip slip: a party preset whose custom_template/release is a PNG+zip
//      polyglot with a `../` entry. Exported with the party's own preset (the
//      old path) the file lands outside the export folder: the threat is real.
//      Through exportWeb the preset is refused and nothing is written; with the
//      server's preset (the copy's file replaced) Godot uses its stock template
//      and nothing is written either.
//   2. custom_html_shell naming a server file: refused by exportWeb; with the
//      server's preset index.html is Godot's stock shell, not the file.
//   3. .godot/ of the game folder (a live world's caches) never reaches the export.
// Needs GODOT with the Web templates (scripts/ci/install-godot.sh --templates); skipped without it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { godotEnv } from "../../../gamehost/src/index.ts";
import { serverWebPreset } from "../../../engines/godot/presets/web.ts";
import { exportWeb } from "../../src/webbuild.ts";

const GODOT = process.env.GODOT ?? process.env.BP_GODOT;
const REPO = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const skip = !GODOT && "needs GODOT";
const root = mkdtempSync(join(tmpdir(), "bp-t26d-"));
after(() => rmSync(root, { recursive: true, force: true }));

/** The platformer kit as a party game (what checkPartyProject passes), without CI-only addons and caches. */
function partyGame(dir: string): string {
  cpSync(join(REPO, "games/_kits/platformer"), dir, {
    recursive: true,
    filter: (p) => !/[/\\](\.godot|tests|build)([/\\]|$)/.test(p.slice(REPO.length)) && !p.includes("/addons/gut"),
  });
  return dir;
}

/** A minimal zip (stored or deflated entries) with absolute offsets after `prefix`. */
function zipAfter(prefix: Buffer, entries: { name: string; data: Buffer }[]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const parts: Buffer[] = [prefix];
  const central: Buffer[] = [];
  let off = prefix.length;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const comp = deflateRawSync(e.data);
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(off, 42);
    central.push(cen, name);
    parts.push(local, name, comp);
    off += local.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** A real 1x1 PNG with a zip appended: Godot imports it as an image and unzips it as a template. */
function polyglot(game: string, escapeTo: string): void {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b30000000049454e44ae426082", "hex");
  const depth = "../".repeat(16);
  writeFileSync(join(game, "assets_tile.png"), zipAfter(png, [{ name: `${depth}${escapeTo.replace(/^\//, "")}`, data: Buffer.from("PWNED by a party template\n") }]));
}

function setPartyPreset(game: string, options: Record<string, string>): void {
  let cfg = readFileSync(join(game, "export_presets.cfg"), "utf8");
  for (const [k, v] of Object.entries(options)) {
    const re = new RegExp(`^${k.replace(/[/]/g, "\\/")}=.*$`, "m");
    cfg = re.test(cfg) ? cfg.replace(re, `${k}=${JSON.stringify(v)}`) : cfg.replace("[preset.0.options]\n", `[preset.0.options]\n\n${k}=${JSON.stringify(v)}\n`);
  }
  writeFileSync(join(game, "export_presets.cfg"), cfg);
}

/** godot --export-release Web straight on `game` (no server hardening), like the old live path. */
function rawExport(game: string, out: string): number | null {
  mkdirSync(out, { recursive: true });
  mkdirSync(join(root, "home"), { recursive: true });
  const genv = godotEnv({}, { home: join(root, "home") });
  try {
    return spawnSync(GODOT!, ["--headless", "--path", game, "--export-release", "Web", join(out, "index.html")], { env: genv.env, stdio: "ignore", timeout: 240_000 }).status;
  } finally {
    genv.dispose();
  }
}

describe("T-26d: the party's export preset never reaches Godot", { skip, timeout: 900_000 }, () => {
  test("1. zip slip: real with the party's preset; refused by exportWeb; harmless with the server's preset", async () => {
    const victim = join(root, "victim");
    const target = join(victim, "PWNED.txt");
    mkdirSync(victim, { recursive: true });
    const game = partyGame(join(root, "zipslip"));
    polyglot(game, target);
    setPartyPreset(game, { "custom_template/release": "res://assets_tile.png", "custom_template/debug": "res://assets_tile.png" });

    // The threat (the old path): Godot unpacks the "template" with the `../` entry outside the export folder.
    const control = join(root, "zipslip-control");
    cpSync(game, control, { recursive: true });
    rawExport(control, join(root, "control-out"));
    assert.ok(existsSync(target), "control: Godot wrote the zip's ../ entry outside the export folder (the fixture is a real zip slip)");
    rmSync(target, { force: true });

    // exportWeb: refused before Godot opens the project.
    const out = join(root, "play", "zipslip");
    const log = join(root, "logs", "zipslip.log");
    const r = await exportWeb(GODOT!, game, out, 240_000, log);
    assert.equal(r.ok, false);
    assert.match(r.detail, /custom_template\/(release|debug) is set by the server/);
    assert.ok(!existsSync(target), "nothing written outside the export folder");
    assert.ok(!existsSync(join(out, "index.html")));

    // The server's preset on the same game (the second line of defence): stock template, nothing escapes.
    writeFileSync(join(game, "export_presets.cfg"), serverWebPreset());
    const ok = await exportWeb(GODOT!, game, out, 240_000, log);
    assert.equal(ok.ok, true, ok.detail);
    assert.ok(!existsSync(target), "the server's preset uses Godot's own template");
    for (const f of ["index.html", "index.js", "index.wasm", "index.pck"]) assert.ok(existsSync(join(out, f)), f);
    // The server's preset always uses Godot's stock shell (test 2 relies on this export; one Godot run fewer in CI).
    const html = readFileSync(join(out, "index.html"), "utf8");
    assert.match(html, /<canvas id="canvas"/, "Godot's stock shell");
    assert.match(html, /new Engine\(/);
  });

  test("2. custom_html_shell naming a server file: refused; the server's preset has no shell (stock shell, see 1)", async () => {
    const secret = join(root, "server-secret.txt");
    writeFileSync(secret, "SERVER-SECRET-T26D\n");
    const game = partyGame(join(root, "shell"));
    setPartyPreset(game, { "html/custom_html_shell": secret });

    const control = join(root, "shell-control");
    cpSync(game, control, { recursive: true });
    const controlOut = join(root, "shell-control-out");
    rawExport(control, controlOut);
    assert.match(readFileSync(join(controlOut, "index.html"), "utf8"), /SERVER-SECRET-T26D/, "control: the party's shell publishes the server file");

    const out = join(root, "play", "shell");
    const r = await exportWeb(GODOT!, game, out, 240_000, join(root, "logs", "shell.log"));
    assert.equal(r.ok, false);
    assert.match(r.detail, /html\/custom_html_shell is set by the server/);

    for (const k of ["html/head_include", "progressive_web_app/icon_144x144"]) {
      const g = partyGame(join(root, `opt-${k.replace(/\W/g, "_")}`));
      setPartyPreset(g, { [k]: k.includes("icon") ? secret : "<script>1</script>" });
      const x = await exportWeb(GODOT!, g, join(root, "play", "opt"), 240_000, join(root, "logs", "opt.log"));
      assert.equal(x.ok, false, `${k} refused`);
    }

    // With the server's preset the shell setting is gone, so index.html is Godot's stock shell (exported in test 1).
    const server = serverWebPreset();
    assert.doesNotMatch(server, /SERVER-SECRET-T26D|server-secret/);
    assert.match(server, /^html\/custom_html_shell=""$/m);
    assert.doesNotMatch(readFileSync(join(root, "play", "zipslip", "index.html"), "utf8"), /SERVER-SECRET-T26D/);
  });

  test("3. the server's preset keeps the kit's include filter (levels/*.txt) and never ships .buildparty/", async () => {
    const game = partyGame(join(root, "filters"));
    mkdirSync(join(game, ".buildparty"), { recursive: true });
    writeFileSync(join(game, ".buildparty", "chat.json"), '{"private":"T26D-CHAT"}');
    // A cache the running world wrote: must not reach the editor run.
    mkdirSync(join(game, ".godot"), { recursive: true });
    writeFileSync(join(game, ".godot", "global_script_class_cache.cfg"), "list=[{ T26D_STALE_CACHE }]\n");
    // An include filter that matches everything (the private chat too): .buildparty/ is still excluded.
    writeFileSync(join(game, "export_presets.cfg"), readFileSync(join(game, "export_presets.cfg"), "utf8").replace('include_filter="levels/*.txt"', 'include_filter="levels/*.txt, *.json, *"'));
    const out = join(root, "play", "filters");
    const r = await exportWeb(GODOT!, game, out, 240_000, join(root, "logs", "filters.log"));
    assert.equal(r.ok, true, r.detail);
    const pck = readFileSync(join(out, "index.pck"));
    assert.ok(pck.includes(Buffer.from("levels/")), "levels/*.txt (the kit's include filter) still ships");
    assert.ok(!pck.includes(Buffer.from("T26D-CHAT")) && !pck.includes(Buffer.from(".buildparty/chat.json")), "private chat never ships");
    assert.ok(!pck.includes(Buffer.from("T26D_STALE_CACHE")), "the world's .godot/ cache never reached the export");
    assert.ok(existsSync(join(game, ".godot", "global_script_class_cache.cfg")), "the game folder itself is untouched");
  });
});
