/**
 * T-26d (spot-check of PR 67/68, findings 1, 2, 3, 5a, 6), without Godot:
 *  - the server's Web preset: what a party preset may and may not set;
 *  - exportWeb hands Godot a copy with the server's preset and no .godot/
 *    (a fake Godot records what it was given);
 *  - the live world's export goes through exportWeb (spy);
 *  - every /party-worlds response, every /play response (gallery or not,
 *    published or not) and /worlds carry the sandbox CSP; patches answer CORS
 *    (preflight included) without credentials.
 * Real-Godot fixtures: tests/godot/export-presets.test.ts. Browser checks
 * (a build page cannot read the app's storage or use the session):
 * app/web/tests/remix-e2e/build-sandbox.spec.ts.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import express from "express";
import { ALWAYS_EXCLUDED, applyServerWebPreset, partyFilters, partyPresetProblem, serverWebPreset } from "../../engines/godot/presets/web.ts";
import { BUILD_HEADERS } from "../../gallery/src/build-headers.ts";
import { GameStore, LocalObjectStore } from "../../gamestore/src/index.ts";
import { assetCover } from "../src/gallery.ts";
import { LiveWorlds } from "../src/live.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { exportWeb } from "../src/webbuild.ts";
import { testConfig } from "./helpers.ts";

const root = mkdtempSync(join(tmpdir(), "bp-t26d-"));
after(() => rmSync(root, { recursive: true, force: true }));

const KIT_PRESET = readFileSync(join(import.meta.dirname, "../../../games/_kits/platformer/export_presets.cfg"), "utf8");

function sandboxed(h: Headers, what: string) {
  assert.match(h.get("content-security-policy") ?? "", /^sandbox allow-scripts/, `${what}: CSP sandbox`);
  assert.doesNotMatch(h.get("content-security-policy") ?? "", /allow-same-origin|allow-top-navigation|allow-popups-to-escape-sandbox/, `${what}: never the app's origin`);
  assert.equal(h.get("access-control-allow-origin"), "*", `${what}: CORS for the opaque origin's own fetches`);
  assert.equal(h.get("access-control-allow-credentials"), null, `${what}: never with credentials`);
}

describe("the server's Web preset", () => {
  test("the kits' presets pass; their include and exclude filters carry over", () => {
    assert.equal(partyPresetProblem(KIT_PRESET), undefined);
    const f = partyFilters(KIT_PRESET);
    assert.deepEqual(f.include, ["levels/*.txt"]);
    assert.ok(f.exclude.includes("tests/*"));
    const out = serverWebPreset(f);
    assert.match(out, /^include_filter="levels\/\*\.txt"$/m);
    for (const x of ALWAYS_EXCLUDED) assert.ok(out.includes(x), x);
    assert.match(out, /^custom_template\/release=""$/m);
    assert.match(out, /^html\/custom_html_shell=""$/m);
    assert.match(out, /^html\/head_include=""$/m);
    assert.match(out, /^progressive_web_app\/enabled=false$/m);
    assert.equal(partyPresetProblem(out), undefined, "the server's own preset passes its check");
  });

  test("a preset pointing Godot at files is refused, however it is spelt", () => {
    const set = (k: string, v: string) => KIT_PRESET.replace("[preset.0.options]\n", `[preset.0.options]\n\n${k}=${v}\n`);
    for (const [k, v] of [
      ["custom_template/release", '"res://assets_tile.png"'],
      ["custom_template/debug", '"/tmp/x.zip"'],
      ["html/custom_html_shell", '"/data/bp.sqlite"'],
      ["html/head_include", '"<script>alert(1)</script>"'],
      ["progressive_web_app/enabled", "true"],
      ["progressive_web_app/icon_144x144", '"/etc/passwd"'],
      ["progressive_web_app/offline_page", '"/etc/hosts"'],
      ['"custom_template/release"', '"res://a.png"'], // a quoted key
      ["custom_template /release", '"res://a.png"'], // spaces inside an unquoted key
      ["custom_template/release", '"\\u002ftmp/x.zip"'], // an escape
      ["html/head_include", '"line one\nline two"'], // over two lines
    ]) {
      const why = partyPresetProblem(set(k!, v!));
      assert.match(why ?? "", /is set by the server/, `${k}=${v}`);
    }
    // In any preset of the file, not only "Web".
    const second = `${KIT_PRESET}\n[preset.1]\n\nname="Linux"\nplatform="Linux"\n\n[preset.1.options]\n\ncustom_template/release="/tmp/x"\n`;
    assert.match(partyPresetProblem(second) ?? "", /custom_template\/release/);
    // Filters must stay inside the game; export_path too.
    assert.match(partyPresetProblem(KIT_PRESET.replace('include_filter="levels/*.txt"', 'include_filter="../../data/*"')) ?? "", /leaves the game/);
    assert.match(partyPresetProblem(KIT_PRESET.replace('include_filter="levels/*.txt"', 'include_filter="/etc/*"')) ?? "", /inside the game/);
    assert.match(partyPresetProblem(KIT_PRESET.replace('export_path="build/web/index.html"', 'export_path="/data/x.html"')) ?? "", /export_path/);
    // Defaults Godot writes when it saves a preset are fine.
    assert.equal(partyPresetProblem(set("progressive_web_app/display", "1")), undefined);
    assert.equal(partyPresetProblem(set("progressive_web_app/background_color", "Color(0, 0, 0, 1)")), undefined);
  });

  test("a huge or never-closing preset is refused at once (party input on the server's thread)", () => {
    const t0 = Date.now();
    const unclosed = `${KIT_PRESET}\nhtml/head_include="${"x\n".repeat(1_000_000)}`;
    assert.match(partyPresetProblem(unclosed) ?? "", /too big/);
    assert.deepEqual(partyFilters(unclosed), { include: [], exclude: [] });
    // Just under the cap, unclosed: parsed in linear time.
    const near = `${KIT_PRESET}\nhtml/head_include="${"x\n".repeat(30_000)}`;
    assert.match(partyPresetProblem(near) ?? "", /head_include/);
    // A long line with no "=" (a backtracking key regex took seconds on this).
    const spaces = `[preset.0]\na${" ".repeat(63_000)}b`;
    partyPresetProblem(spaces);
    partyFilters(spaces);
    assert.ok(Date.now() - t0 < 500, `took ${Date.now() - t0} ms`);
  });

  test("applyServerWebPreset replaces the copy's file (never writes through a link); a missing file gets the server's", () => {
    const dir = join(root, "apply");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "export_presets.cfg"), KIT_PRESET);
    assert.deepEqual(applyServerWebPreset(dir), { ok: true });
    assert.match(readFileSync(join(dir, "export_presets.cfg"), "utf8"), /Written by the BuildParty server/);
    const link = join(root, "apply-link");
    mkdirSync(link, { recursive: true });
    const victim = join(root, "victim.cfg");
    writeFileSync(victim, "keep me");
    symlinkSync(victim, join(link, "export_presets.cfg"));
    assert.equal(applyServerWebPreset(link).ok, false);
    assert.equal(readFileSync(victim, "utf8"), "keep me");
    const none = join(root, "apply-none");
    mkdirSync(none, { recursive: true });
    assert.deepEqual(applyServerWebPreset(none), { ok: true });
    assert.ok(existsSync(join(none, "export_presets.cfg")));
  });
});

/** A fake Godot: records its --path folder (files and the preset it got), then writes an export. */
function fakeGodot(): { bin: string; seen: () => { files: string[]; preset: string } } {
  const rec = join(root, "fake-seen");
  const bin = join(root, "fake-godot");
  writeFileSync(
    bin,
    `#!/bin/sh
src=""; out=""; prev=""
for a in "$@"; do
  [ "$prev" = "--path" ] && src="$a"
  prev="$a"; out="$a"
done
mkdir -p "${rec}"
(cd "$src" && find . -mindepth 1 | sort) > "${rec}/files"
cp "$src/export_presets.cfg" "${rec}/preset"
d=$(dirname "$out")
for f in index.html index.js index.wasm index.pck; do echo x > "$d/$f"; done
`,
  );
  chmodSync(bin, 0o755);
  return { bin, seen: () => ({ files: readFileSync(join(rec, "files"), "utf8").trim().split("\n"), preset: readFileSync(join(rec, "preset"), "utf8") }) };
}

function game(dir: string): string {
  mkdirSync(join(dir, ".godot", "imported"), { recursive: true });
  mkdirSync(join(dir, ".buildparty"), { recursive: true });
  writeFileSync(join(dir, "project.godot"), 'config_version=5\n\n[application]\n\nconfig/name="t26d"\nrun/main_scene="res://main.tscn"\n');
  writeFileSync(join(dir, "main.tscn"), '[gd_scene format=3]\n\n[node name="Main" type="Node2D"]\n');
  writeFileSync(join(dir, "export_presets.cfg"), KIT_PRESET);
  writeFileSync(join(dir, ".godot", "global_script_class_cache.cfg"), "list=[]\n");
  writeFileSync(join(dir, ".godot", "uid_cache.bin"), "x");
  writeFileSync(join(dir, ".godot", "imported", "main.scn"), "RSRC");
  writeFileSync(join(dir, ".buildparty", "chat.json"), "{}");
  return dir;
}

describe("exportWeb", () => {
  test("Godot gets a copy with the server's preset and without the folder's .godot/; the folder is untouched", async () => {
    const g = fakeGodot();
    const src = game(join(root, "game-a"));
    const out = join(root, "play", "game-a");
    const r = await exportWeb(g.bin, src, out, 60_000, join(root, "logs", "a.log"));
    assert.equal(r.ok, true, r.detail);
    const seen = g.seen();
    assert.ok(!seen.files.some((f) => f === "./.godot" || f.startsWith("./.godot/")), `no .godot in the export input: ${seen.files.join(" ")}`);
    assert.match(seen.preset, /Written by the BuildParty server/);
    assert.match(seen.preset, /exclude_filter="[^"]*\.buildparty\/\*/);
    assert.equal(readFileSync(join(src, "export_presets.cfg"), "utf8"), KIT_PRESET, "the live folder keeps its own file");
    assert.ok(existsSync(join(src, ".godot", "uid_cache.bin")), "the live folder keeps its cache");
    for (const f of ["index.html", "index.js", "index.wasm", "index.pck"]) assert.ok(existsSync(join(out, f)), f);
  });

  test("a party preset that names a template is refused before Godot starts", async () => {
    const g = fakeGodot();
    rmSync(join(root, "fake-seen"), { recursive: true, force: true });
    const src = game(join(root, "game-b"));
    writeFileSync(join(src, "export_presets.cfg"), KIT_PRESET.replace('custom_template/release=""', 'custom_template/release="res://t.png"'));
    const r = await exportWeb(g.bin, src, join(root, "play", "game-b"), 60_000, join(root, "logs", "b.log"));
    assert.equal(r.ok, false);
    assert.match(r.detail, /custom_template\/release/);
    assert.ok(!existsSync(join(root, "fake-seen", "files")), "Godot never ran");
    assert.match(readFileSync(join(root, "logs", "b.log"), "utf8"), /custom_template/);
  });

  // T-45 found a running world can plant a symlink in the game's cache and an export would copy the server
  // file it names into a public download. The web path: .godot/ is never copied, and any other link is refused.
  test("a symlink to a server file: in .godot/ it never reaches Godot, anywhere else the export is refused", async () => {
    const g = fakeGodot();
    const secret = join(root, "server-secret-link.txt");
    writeFileSync(secret, "T26D-LINKED-SECRET");
    const src = game(join(root, "game-link"));
    symlinkSync(secret, join(src, ".godot", "imported", "icon.png-0000.ctex"));
    const r = await exportWeb(g.bin, src, join(root, "play", "game-link"), 60_000, join(root, "logs", "link.log"));
    assert.equal(r.ok, true, r.detail);
    assert.ok(!g.seen().files.some((f) => f.includes("ctex")), "the cache link was not copied");

    rmSync(join(root, "fake-seen"), { recursive: true, force: true });
    mkdirSync(join(src, "assets"), { recursive: true });
    symlinkSync(secret, join(src, "assets", "tile.png"));
    symlinkSync(root, join(src, "assets", "dir-link"));
    const r2 = await exportWeb(g.bin, src, join(root, "play", "game-link"), 60_000, join(root, "logs", "link.log"));
    assert.equal(r2.ok, false);
    assert.match(r2.detail, /symlinks/);
    assert.ok(!existsSync(join(root, "fake-seen", "files")), "Godot never ran");
  });
});

describe("the live world's builds", () => {
  const calls: { godot: string; src: string; out: string; timeout: number; log: string }[] = [];
  const live = new LiveWorlds({
    godot: "/opt/godot-for-t26d",
    gamesDir: join(root, "games"),
    workDir: join(root, "work"),
    patchDir: join(root, "patches"),
    webExportTimeoutMs: 1234,
    log: () => undefined,
    exportWeb: async (godot, src, out, timeout, log) => {
      calls.push({ godot, src, out, timeout, log });
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "index.html"), "<p>world</p>");
      return { ok: true, detail: "ok" };
    },
  });
  const lr = live.lr as unknown as Record<string, unknown>;
  lr.version = () => ({ base: "v1", patches: [] });
  lr.bases = () => ["v1"];
  lr.buildDir = (_p: string, b?: string) => ((b ?? "v1") === "v1" ? join(root, "builds", "p_a", "v1") : undefined);
  (live as unknown as { webKeys: Map<string, string> }).webKeys.set("p_a", "a".repeat(32));
  (live as unknown as { games: unknown }).games = { view: () => ({ token: "game-token" }) };
  let base = "";
  let server: ReturnType<express.Express["listen"]>;
  /** p_b's exports: pending until released (the wait page), p_c's fail (the 503 page). */
  let release: (r: { ok: boolean; detail: string }) => void = () => undefined;
  const slow = new LiveWorlds({
    godot: "/opt/godot-for-t26d",
    gamesDir: join(root, "games"),
    workDir: join(root, "work-slow"),
    patchDir: join(root, "patches-slow"),
    log: () => undefined,
    exportWeb: (_g, src) => (src.includes("p_c") ? Promise.resolve({ ok: false, detail: "no" }) : new Promise((ok) => (release = ok))),
  });
  const slr = slow.lr as unknown as Record<string, unknown>;
  slr.version = () => ({ base: "v1", patches: [] });
  slr.bases = () => ["v1"];
  slr.buildDir = (p: string, b?: string) => ((b ?? "v1") === "v1" ? join(root, "builds", p, "v1") : undefined);
  (slow as unknown as { webKeys: Map<string, string> }).webKeys.set("p_b", "b".repeat(32));
  (slow as unknown as { webKeys: Map<string, string> }).webKeys.set("p_c", "c".repeat(32));
  let slowBase = "";
  let slowServer: ReturnType<express.Express["listen"]>;
  before(async () => {
    const s2 = express();
    s2.use(slow.webRouter());
    slowServer = s2.listen(0, "127.0.0.1");
    await new Promise((r) => slowServer.once("listening", r));
    slowBase = `http://127.0.0.1:${(slowServer.address() as AddressInfo).port}`;
  });
  after(() => {
    release({ ok: false, detail: "done" });
    slowServer.closeAllConnections();
    slowServer.close();
  });
  before(async () => {
    const app = express();
    app.use(live.patchRouter({ isMember: () => false }));
    app.use(live.webRouter());
    server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    mkdirSync(join(root, "patches", "p_a"), { recursive: true });
    writeFileSync(join(root, "patches", "p_a", `p1-${"0".repeat(32)}.pck`), "pck");
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test("the export is the Godot adapter's hardened web export (one path), on the world's build folder", async () => {
    const r = await fetch(`${base}/party-worlds/p_a/${"a".repeat(32)}/v1/index.html`);
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.godot, "/opt/godot-for-t26d");
    assert.equal(calls[0]!.src, join(root, "builds", "p_a", "v1"));
    assert.equal(calls[0]!.timeout, 1234);
    assert.match(calls[0]!.log, /\.export\.log$/);
    sandboxed(r.headers, "a world page");
  });

  test("every /party-worlds response is sandboxed: 200s, 404s, the wait page", async () => {
    for (const path of [`/party-worlds/p_a/${"a".repeat(32)}/v1/index.html`, `/party-worlds/p_a/${"b".repeat(32)}/v1/index.html`, `/party-worlds/p_a/${"a".repeat(32)}/v1/nope.js`]) {
      const r = await fetch(base + path);
      sandboxed(r.headers, `${path} (${r.status})`);
    }
    // The failure first: exports run one at a time, so p_b's pending one would queue it.
    const failed = await fetch(`${slowBase}/party-worlds/p_c/${"c".repeat(32)}/v1/index.html`);
    assert.equal(failed.status, 503);
    assert.match(await failed.text(), /could not be built/);
    sandboxed(failed.headers, "the failure page");
    const wait = await fetch(`${slowBase}/party-worlds/p_b/${"b".repeat(32)}/v1/index.html`);
    assert.match(await wait.text(), /Getting the newest version/, "the wait page");
    sandboxed(wait.headers, "the wait page");
    release({ ok: false, detail: "done" });
  });

  test("patches answer CORS for a sandboxed world (preflight with the game-token header), never with credentials", async () => {
    const url = `${base}/patches/p_a/p1-${"0".repeat(32)}.pck`;
    const pre = await fetch(url, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "GET", "access-control-request-headers": "x-bp-game-token" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "*");
    assert.match(pre.headers.get("access-control-allow-headers") ?? "", /x-bp-game-token/);
    assert.equal(pre.headers.get("access-control-allow-credentials"), null);
    const ok = await fetch(url, { headers: { origin: "null", "x-bp-game-token": "game-token" } });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "pck");
    assert.equal(ok.headers.get("access-control-allow-origin"), "*");
    const no = await fetch(url, { headers: { origin: "null" } });
    assert.equal(no.status, 403, "still members only");
  });
});

describe("/play and /worlds builds run sandboxed, with or without a gallery, published or not", () => {
  // One party server per test process (Colyseus's matchMaker is process-wide): without a gallery,
  // BP_T26D_NO_GALLERY=1 (tests/t26d-play-no-gallery.test.ts runs this file that way).
  const noGallery = process.env.BP_T26D_NO_GALLERY === "1";
  let withGallery: PartyServer;
  let a = "";
  before(async () => {
    const dir = join(root, "srv");
    const web = join(dir, "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, "index.html"), "<!doctype html><title>BuildParty</title>");
    const playDir = join(dir, "play");
    mkdirSync(join(playDir, "unpublished-game"), { recursive: true });
    writeFileSync(join(playDir, "unpublished-game", "index.html"), "<p>party build</p>");
    const worldsDir = join(dir, "worlds");
    mkdirSync(join(worldsDir, "kit", "web"), { recursive: true });
    writeFileSync(join(worldsDir, "kit", "web", "index.html"), "<p>kit</p>");
    const c1 = await testConfig({ gamesDir: join(dir, "games"), playDir, webDir: web, adminIds: [] });
    const games = new GameStore({ root: c1.gamesDir, objects: new LocalObjectStore(join(dir, "objects")) });
    withGallery = noGallery
      ? createPartyServer(c1, { games: null, worldsDir } as never)
      : createPartyServer(c1, { games: null, gameStore: games, worldsDir, gallery: { remixUrl: (s: string, v: string) => `/remix/${s}?version=${v}`, generateCover: assetCover({ providers: [] }) } } as never);
    await withGallery.listen();
    a = `http://127.0.0.1:${c1.port}`;
  });
  after(async () => {
    await withGallery?.close();
  });

  test("a party's unpublished /play build (the gallery's serveParty path) and its 404s", async () => {
    for (const origin of [a]) {
      const r = await fetch(`${origin}/play/unpublished-game/index.html`);
      assert.equal(r.status, 200, origin);
      assert.equal(await r.text(), "<p>party build</p>");
      sandboxed(r.headers, `${origin} unpublished build`);
      const t = await fetch(`${origin}/play/unpublished-game/_t/bpt1.x.y/index.html`);
      sandboxed(t.headers, `${origin} ticket link (${t.status})`);
      sandboxed((await fetch(`${origin}/play/missing-game/index.html`)).headers, `${origin} 404`);
    }
  });

  test("/worlds/<slug>/ (the image's builds, also opened with a world ticket)", async () => {
    const r = await fetch(`${a}/worlds/kit/index.html`);
    assert.equal(r.status, 200);
    sandboxed(r.headers, "/worlds");
  });

  test("the API never lets another origin (or a sandboxed build, origin null) read it with the browser's credentials", async () => {
    for (const origin of ["https://evil.example", "null"]) {
      const pre = await fetch(`${a}/auth/me`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET" } });
      assert.equal(pre.headers.get("access-control-allow-credentials"), null, `${origin}: preflight`);
      assert.notEqual(pre.headers.get("access-control-allow-origin"), origin, `${origin}: not reflected`);
      const r = await fetch(`${a}/health`, { headers: { origin } });
      assert.equal(r.headers.get("access-control-allow-credentials"), null, `${origin}: response`);
      assert.notEqual(r.headers.get("access-control-allow-origin"), origin);
    }
    // The sandboxed world's patch preflight still passes (through the Colyseus listener that answers every OPTIONS).
    const pre = await fetch(`${a}/patches/p_x/p1-${"0".repeat(32)}.pck`, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "GET", "access-control-request-headers": "x-bp-game-token" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "*");
    assert.match(pre.headers.get("access-control-allow-headers") ?? "", /x-bp-game-token/i);
  });

  test("BUILD_HEADERS is the one helper", () => {
    assert.deepEqual(Object.keys(BUILD_HEADERS).sort(), ["access-control-allow-origin", "content-security-policy", "cross-origin-resource-policy", "x-content-type-options"]);
  });
});
