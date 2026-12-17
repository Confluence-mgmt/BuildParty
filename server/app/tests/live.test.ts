/**
 * T-20b without Godot: the patch route serves a party's patch files to its
 * members only; a party's world starts on its own game folder (tracked) when
 * that folder has the Reload addon, and as before otherwise; a merge for a
 * party with no world is queued for the next start, never an error.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameManager, type GameHost, type GameInfo, type StartRequest } from "../../gamehost/src/index.ts";
import { LiveWorlds, reloadable } from "../src/live.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";

/** A game host that only records starts (no processes). */
class FakeHost implements GameHost {
  readonly kind = "local" as const;
  starts: StartRequest[] = [];
  private infos = new Map<string, GameInfo>();
  private ls = new Set<(i: GameInfo) => void>();
  async start(req: StartRequest) {
    this.starts.push(req);
    const info: GameInfo = { partyId: req.partyId, gameSlug: req.gameSlug, version: req.version, host: "local", status: "running", url: `/play/${req.partyId}`, token: `tok-${req.partyId}`, restarts: 0 };
    this.infos.set(req.partyId, info);
    for (const l of this.ls) l(info);
    return { url: info.url, token: info.token };
  }
  async stop(partyId: string) {
    const i = this.infos.get(partyId);
    if (!i) return;
    const next = { ...i, status: "stopped" as const };
    this.infos.set(partyId, next);
    for (const l of this.ls) l(next);
  }
  status(partyId: string) {
    return this.infos.get(partyId);
  }
  logs() {
    return [];
  }
  onChange(l: (i: GameInfo) => void) {
    this.ls.add(l);
    return () => void this.ls.delete(l);
  }
  async close() {}
}

const root = mkdtempSync(join(tmpdir(), "bp-live-"));
const host = new FakeHost();
const games = new GameManager(host, { idleMs: 0 });
const live = new LiveWorlds({ godot: "/nonexistent/godot", gamesDir: join(root, "games"), workDir: join(root, "work"), patchDir: join(root, "patches"), log: () => undefined });
let app: PartyServer;
let base = "";

before(async () => {
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play") });
  base = `http://127.0.0.1:${config.port}`;
  app = createPartyServer(config, { games, live });
  await app.listen();
});

after(async () => {
  await app?.close();
});

const PATCH = `p1-${"ab".repeat(16)}.pck`;

test("patch files: members of that party only (game token or member token); others get 403; names are unguessable", async () => {
  const a = (await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5 })).json;
  const b = (await postJson(base, "/parties", { hostName: "Bo", budgetUsd: 5 })).json;
  mkdirSync(join(root, "patches", a.partyId), { recursive: true });
  writeFileSync(join(root, "patches", a.partyId, PATCH), "pck-bytes");
  await games.start({ partyId: a.partyId, gameSlug: "mp-smoke", version: "main" });
  await games.start({ partyId: b.partyId, gameSlug: "mp-smoke", version: "main" });
  const get = (party: string, file: string, headers: Record<string, string>) => fetch(`${base}/patches/${party}/${file}`, { headers });

  const byGame = await get(a.partyId, PATCH, { "x-bp-game-token": `tok-${a.partyId}` });
  assert.equal(byGame.status, 200, "a player in the world (the party's game token)");
  assert.equal(await byGame.text(), "pck-bytes");
  assert.equal(byGame.headers.get("cache-control"), "private, no-store");
  assert.equal((await get(a.partyId, PATCH, { authorization: `Bearer ${a.hostToken}` })).status, 200, "the host's token");
  // T-26 (PR 50 spot-check): a regular member's token, not only the host's.
  const ben = await (await Friend.join(`ws://127.0.0.1:${new URL(base).port}`, a.partyId, { name: "Ben", inviteToken: a.inviteToken })).ready();
  const bo2 = await (await Friend.join(`ws://127.0.0.1:${new URL(base).port}`, b.partyId, { name: "Cy", inviteToken: b.inviteToken })).ready();
  const byMember = await get(a.partyId, PATCH, { authorization: `Bearer ${ben.welcome!.memberToken}` });
  assert.equal(byMember.status, 200, "a member's token");
  await byMember.arrayBuffer();
  const otherMember = await get(a.partyId, PATCH, { authorization: `Bearer ${bo2.welcome!.memberToken}` });
  assert.equal(otherMember.status, 403, "another party's member token");
  await otherMember.arrayBuffer();
  await ben.room.leave().catch(() => undefined);
  await bo2.room.leave().catch(() => undefined);

  for (const [why, headers] of [
    ["no token", {}],
    ["a wrong game token", { "x-bp-game-token": "nope" }],
    ["another party's game token", { "x-bp-game-token": `tok-${b.partyId}` }],
    ["another party's host token", { authorization: `Bearer ${b.hostToken}` }],
  ] as const) {
    const r = await get(a.partyId, PATCH, headers);
    assert.equal(r.status, 403, why);
    await r.arrayBuffer();
  }
  // A guessed name (a version number alone) is not a patch name.
  const guess = await get(a.partyId, "p1.pck", { "x-bp-game-token": `tok-${a.partyId}` });
  assert.equal(guess.status, 404);
  await guess.arrayBuffer();
  const trav = await get(a.partyId, "..%2F..%2Fparty.sqlite", { "x-bp-game-token": `tok-${a.partyId}` });
  assert.equal(trav.status, 404);
  await trav.arrayBuffer();
});

test("a world starts on the image's build unless the party's game folder has the Reload addon", async () => {
  const p = (await postJson(base, "/parties", { hostName: "Cy", budgetUsd: 5 })).json;
  const dir = join(root, "games", "plain");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.godot"), "config_version=5\n");
  assert.equal(reloadable(dir), false);
  await games.start({ partyId: p.partyId, gameSlug: "plain", version: "main" });
  assert.deepEqual(host.starts.at(-1), { partyId: p.partyId, gameSlug: "plain", version: "main" }, "as asked");
  assert.equal(live.lr.version(p.partyId), undefined, "not tracked");
});

test("a merge for a party with no world is queued for the next start, never an error", async () => {
  const r = await live.merged("p_none", { gameDir: join(root, "games", "plain"), task: "x" });
  assert.deepEqual(r, { ok: true, queued: true });
});

test("a reload through the merge queue's live step settles: a later world start is still announced", async () => {
  const p = (await postJson(base, "/parties", { hostName: "Dee", budgetUsd: 5 })).json;
  // A reloadable, imported-looking game (no Godot needed to track it).
  const dir = join(root, "games", "relo");
  for (const [f, t] of Object.entries({
    "project.godot": "config_version=5\n",
    "addons/bp_reload/reload.gd": "extends Node\n",
    ".godot/global_script_class_cache.cfg": "list=[]\n",
    ".godot/imported/.keep": "",
  })) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), t);
  }
  await games.start({ partyId: p.partyId, gameSlug: "relo", version: "main" });
  assert.equal(host.starts.at(-1)!.version, "v1", "tracked: the party's own build");
  const events: string[] = [];
  const off = live.onEvent((id, e) => id === p.partyId && events.push(e.kind === "reload" ? e.reload.event : e.kind));
  try {
    writeFileSync(join(dir, "project.godot"), "config_version=5\n[input]\njump={}\n");
    // The fake host never launches Godot, so the world has no control folder: the restart is queued.
    const r = await live.liveTarget(p.partyId).apply({ gameDir: dir, version: "v2", changes: [] } as never);
    assert.equal(r.ok, true);
    assert.ok(events.includes("world.reloading"));
    await games.stop(p.partyId);
    await games.start({ partyId: p.partyId, gameSlug: "relo", version: "main" });
    assert.ok(events.includes("started"), `a start after a queue reload is announced: ${events}`);
  } finally {
    off();
  }
});
