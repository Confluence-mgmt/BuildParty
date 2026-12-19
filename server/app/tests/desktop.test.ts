/**
 * T-45: GET /games/:id/desktop/:platform. Same access as the project download
 * (the party, or the gallery's rule), one build per commit, one at a time,
 * 202 while building, the zip once built. A fake exporter stands in for
 * Godot (the real export is server/engines' desktop.godot.test.ts).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore } from "../../gamestore/src/index.ts";
import { partyAgents, PartyAgents, storeCommits } from "../src/agents.ts";
import { desktopLinks, prune, type DesktopExporter } from "../src/desktop.ts";
import { downloadAccess } from "../src/export.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import type { DesktopExportOptions, DesktopExportResult } from "../../engines/godot/export-desktop/index.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";

let app: PartyServer;
let base = "";
let ws = "";
let games: GameStore;
const agents = new Map<string, PartyAgents>();

/** Builds on demand: each call waits until the test releases it. */
class FakeExporter implements DesktopExporter {
  calls: { dir: string; out: string; opts?: DesktopExportOptions }[] = [];
  fail = false;
  private release: (() => void)[] = [];
  desktop(dir: string, out: string, opts?: DesktopExportOptions): Promise<DesktopExportResult> {
    this.calls.push({ dir, out, opts });
    return new Promise((done) => {
      this.release.push(() => {
        if (this.fail) return done({ ok: false, detail: "exit 1" });
        mkdirSync(out, { recursive: true });
        const platforms = ["windows", "linux", "macos"].map((id) => {
          writeFileSync(join(out, `${opts?.slug}-${id}.zip`), `zip of ${id}`);
          return { id, label: id, arch: "x86_64", signed: false, dir: id, executable: "x", zip: `${opts?.slug}-${id}.zip`, zipBytes: 9, zipSha256: "", files: [] };
        });
        writeFileSync(join(out, "desktop.json"), JSON.stringify({ format: 1, slug: opts?.slug, title: "t", godot: "4.6.3", godotSteam: false, builtAt: "", platforms }));
        done({ ok: true, detail: "ok" });
      });
    });
  }
  finishAll(): void {
    for (const r of this.release.splice(0)) r();
  }
}
const exporter = new FakeExporter();

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-desktop-route-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  games = new GameStore({ root: config.gamesDir });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    agents: (store) => (partyId) => {
      const a = partyAgents({ config, store, gameStore: games, publicUrl: base, log: () => undefined })(partyId) as PartyAgents;
      agents.set(partyId, a);
      return a;
    },
    games: null,
    gameStore: games,
    desktop: { exporter, buildsDir: join(root, "desktop-builds") },
  });
  await app.listen();
});

after(async () => {
  exporter.finishAll();
  await app?.close();
});

async function party(host: string, friend: string) {
  const created = await postJson(base, "/parties", { hostName: host, budgetUsd: 5 });
  const { partyId, hostToken, inviteToken } = created.json;
  await (await Friend.join(ws, partyId, { name: host, hostToken })).ready();
  const f = await (await Friend.join(ws, partyId, { name: friend, inviteToken })).ready();
  return { partyId: partyId as string, hostToken: hostToken as string, memberToken: f.welcome!.memberToken as string };
}

async function get(path: string, token?: string) {
  const r = await fetch(`${base}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const body = Buffer.from(await r.arrayBuffer());
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(body.toString());
  } catch {
    /* a zip */
  }
  return { status: r.status, type: r.headers.get("content-type") ?? "", disposition: r.headers.get("content-disposition") ?? "", body, json };
}

/** A store game of party a, tagged bp-v1; `files` decides the engine. */
async function storeGame(slug: string, partyId: string, files: Record<string, string>) {
  const dir = games.workspaceDir(slug);
  mkdirSync(join(dir, ".buildparty"), { recursive: true });
  writeFileSync(join(dir, ".buildparty", "GameSoul.md"), `# ${slug}\n`);
  (agents.get(partyId)! as unknown as { intoStore(s: string, d: string): void }).intoStore(slug, dir);
  await storeCommits(async (c) => {
    for (const [f, body] of Object.entries(files)) writeFileSync(join(c.gameDir, f), body);
    return { status: "passed" };
  }, games)({ gameDir: dir, task: "Make it", acceptance: [], out: join(dir, "..", "out"), taskId: "P-01", laneId: "l1" });
  games.tag(slug, "bp-v1");
}

test("the party builds a version for desktop once, then downloads each platform; others are refused", async () => {
  const a = await party("Ana", "Ben");
  const b = await party("Cy", "Dee");
  const slug = "crate-desk";
  await storeGame(slug, a.partyId, { "project.godot": 'config_version=5\n\n[application]\n\nconfig/name="Crate"\n' });
  const url = (p: string, extra = "") => `/games/${slug}/desktop/${p}?version=bp-v1&party=${a.partyId}${extra}`;

  // Not allowed: another party, no token, a wrong platform, main, an unknown version.
  assert.equal((await get(`/games/${slug}/desktop/linux?version=bp-v1&party=${b.partyId}`, b.hostToken)).status, 403);
  assert.equal((await get(`/games/${slug}/desktop/linux?version=bp-v1&party=${a.partyId}`)).status, 403);
  assert.equal((await get(`/games/${slug}/desktop/linux?version=bp-v1&party=${a.partyId}`, b.hostToken)).status, 403);
  assert.equal((await get(url("amiga"), a.hostToken)).status, 400);
  assert.equal((await get(`/games/${slug}/desktop/linux?version=main&party=${a.partyId}`, a.hostToken)).status, 400);
  assert.equal((await get(`/games/${slug}/desktop/linux?version=bp-v9&party=${a.partyId}`, a.hostToken)).status, 404);
  assert.equal(exporter.calls.length, 0);

  // First ask starts the build (202); asking again while it runs does not start another.
  const first = await get(url("linux", "&prepare=1"), a.memberToken);
  assert.equal(first.status, 202);
  assert.equal(first.json.state, "building");
  assert.equal((await get(url("windows"), a.hostToken)).status, 202);
  assert.equal(exporter.calls.length, 1);
  assert.equal(exporter.calls[0]!.opts?.slug, slug);
  assert.equal(exporter.calls[0]!.opts?.version, "bp-v1");
  assert.match(exporter.calls[0]!.dir, /\.versions/);
  assert.equal(exporter.calls[0]!.opts?.keepFolders, false, "the route keeps only the zips");
  assert.ok(exporter.calls[0]!.opts?.files?.includes("project.godot"), "the commit's tracked files only");
  assert.ok(!exporter.calls[0]!.opts?.files?.some((f) => f.startsWith(".godot/")));

  // Another game waits while one builds (one desktop build per server).
  await storeGame("other-desk", a.partyId, { "project.godot": 'config_version=5\n\n[application]\n\nconfig/name="O"\n' });
  assert.equal((await get(`/games/other-desk/desktop/linux?version=bp-v1&party=${a.partyId}`, a.hostToken)).status, 503);

  exporter.finishAll();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await get(url("linux", "&prepare=1"), a.hostToken)).json.state, "ready");
  for (const p of ["windows", "linux", "macos"]) {
    const r = await get(url(p), a.memberToken);
    assert.equal(r.status, 200, r.body.toString());
    assert.equal(r.type, "application/zip");
    assert.match(r.disposition, new RegExp(`attachment; filename="crate-desk-bp-v1-${p}\\.zip"`));
    assert.equal(r.body.toString(), `zip of ${p}`);
  }
  assert.equal(exporter.calls.length, 1, "built once per commit");
});

test("a failed build is reported and not retried at once; a non-Godot game has no desktop build", async () => {
  const a = await party("Eve", "Fay");
  exporter.fail = true;
  await storeGame("broken-desk", a.partyId, { "project.godot": 'config_version=5\n\n[application]\n\nconfig/name="B"\n' });
  const url = `/games/broken-desk/desktop/linux?version=bp-v1&party=${a.partyId}`;
  const calls = exporter.calls.length;
  assert.equal((await get(url, a.hostToken)).status, 202);
  exporter.finishAll();
  await new Promise((r) => setTimeout(r, 50));
  const r = await get(url, a.hostToken);
  assert.equal(r.status, 409);
  assert.equal(r.json.state, "failed");
  assert.equal(exporter.calls.length, calls + 1);
  exporter.fail = false;

  await storeGame("roblox-desk", a.partyId, { "default.project.json": '{"name":"r","tree":{"$className":"DataModel"}}' });
  const rb = await get(`/games/roblox-desk/desktop/windows?version=bp-v1&party=${a.partyId}`, a.hostToken);
  assert.equal(rb.status, 404);
  assert.match(String(rb.json.error), /Godot/);
});

test("desktop links for a game page: three platforms, macOS marked unsigned, link key carried", () => {
  const l = desktopLinks("crate", "bp-v2", "k/1");
  assert.deepEqual(
    l.map((x) => [x.platform, x.unsigned]),
    [["windows", false], ["linux", false], ["macos", true]],
  );
  assert.equal(l[2]!.url, "/games/crate/desktop/macos?version=bp-v2&k=k%2F1");
  assert.match(l[2]!.label, /unsigned/);
  assert.ok(l[2]!.note);
});

test("a visitor let in by the gallery rule gets no party key, so a made-up party id is not a new rate-limit bucket", async () => {
  const req = { query: { party: "made-up-123" }, get: () => undefined } as never;
  const d = { store: { hasParty: () => false, isSeat: () => false }, games: { exists: () => true, meta: () => ({ parties: ["real"] }) }, ensureRoom: async () => undefined, allow: () => true } as never;
  assert.deepEqual(await downloadAccess(d, req, "g"), { ok: true, party: false, partyId: "" });
});

test("prune keeps the most recently used builds and never the one just made", () => {
  const root = mkdtempSync(join(tmpdir(), "bp-desktop-prune-"));
  const make = (id: string, c: string, at: number) => {
    const dir = join(root, id, c);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "desktop.json"), JSON.stringify({ format: 1, platforms: [] }));
    utimesSync(dir, at, at);
    return dir;
  };
  const a = make("a", "c1", 1000);
  const b = make("a", "c2", 2000);
  const c = make("b", "c3", 3000);
  const fresh = make("b", "c4", 500);
  const gone = prune(root, 2, fresh);
  assert.deepEqual(gone.sort(), [a, b].sort());
  assert.ok(existsSync(c) && existsSync(fresh));
});
