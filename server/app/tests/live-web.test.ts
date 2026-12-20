/**
 * T-26 review round 1: the per-party web builds at
 * /party-worlds/:partyId/:key/:base/:file. Only the party's own 128-bit key
 * opens its build; files outside the export never leak; a failed export is
 * not retried on every visit and links fall back to the image's build.
 * LiveReload and the Godot export are stubbed.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import express from "express";
import { LiveWorlds } from "../src/live.ts";

const root = mkdtempSync(join(tmpdir(), "bp-live-web-"));
const live = new LiveWorlds({ godot: "/nonexistent/godot", gamesDir: join(root, "games"), workDir: join(root, "work"), patchDir: join(root, "patches"), log: () => undefined });
const lr = live.lr as unknown as Record<string, unknown>;
const bases: Record<string, string> = { p_a: "v1", p_b: "v1", p_c: "v2", p_d: "v1" };
lr.version = (p: string) => (bases[p] ? { base: bases[p], patches: [] } : undefined);
/** The bases each party's world has run (LiveReload keeps a build dir for each). */
const ran: Record<string, Set<string>> = { p_a: new Set(["v1", "v3"]), p_b: new Set(["v1", "v2", "v4", "v5", "v6"]), p_c: new Set(["v1", "v2", "v3", "v4"]), p_d: new Set(["v1", "v2"]) };
// Every build LiveReload made, in order, failed restarts included (the world's base is version()).
lr.bases = (p: string) => [...(ran[p] ?? [])];
lr.forget = () => undefined;
lr.settled = async () => undefined;
lr.buildDir = (p: string, b?: string) => {
  const v = b ?? bases[p];
  return v && ran[p]?.has(v) ? join(root, "builds", p, v) : undefined;
};
lr.game = () => undefined;
let exports = 0;
let failNext = false;
let hold: Promise<void> | undefined;
(live as unknown as { exportWeb: (src: string, out: string) => Promise<boolean> }).exportWeb = async (_src, out) => {
  exports++;
  await hold;
  if (failNext) return false;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "index.html"), `<p>${out}</p>`);
  writeFileSync(join(out, "index.wasm"), "wasm");
  return true;
};
const keys = (live as unknown as { webKeys: Map<string, string> }).webKeys;
keys.set("p_a", "a".repeat(32));
keys.set("p_b", "b".repeat(32));
keys.set("p_c", "c".repeat(32));
keys.set("p_d", "d".repeat(32));
/** T-96: the base a restart in progress moves to, by party. */
const restarting: Record<string, string | undefined> = {};
lr.restartingTo = (p: string) => restarting[p];

let base = "";
let server: ReturnType<express.Express["listen"]>;
before(async () => {
  const app = express();
  app.use(live.webRouter());
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(root, { recursive: true, force: true });
});
const get = (path: string) => fetch(base + path);

test("only the party's own key opens its build; bad names and unknown bases are 404", async () => {
  const a = live.webPath("p_a")!;
  assert.match(a, /^\/party-worlds\/p_a\/a{32}\/v1\/index\.html$/);
  assert.equal((await get(a)).status, 200);
  assert.equal(await (await get(a.replace("index.html", "index.wasm"))).text(), "wasm");
  assert.equal((await get(`/party-worlds/p_a/${"b".repeat(32)}/v1/index.html`)).status, 404, "party B's key does not open party A");
  assert.equal((await get(`/party-worlds/p_a/${"a".repeat(31)}/v1/index.html`)).status, 404, "a short key");
  assert.equal((await get(`/party-worlds/p_c/${"a".repeat(32)}/v1/index.html`)).status, 404, "an unknown party");
  assert.equal((await get(`/party-worlds/p_a/${"a".repeat(32)}/v9/index.html`)).status, 404, "a base the party never ran");
  assert.equal((await get(`/party-worlds/p_a/${"a".repeat(32)}/v1/.hidden`)).status, 404, "a dot file");
  assert.equal((await get(`/party-worlds/p_a/${"a".repeat(32)}/v1/..%2F..%2Fsecret`)).status, 404, "a path out of the export");
  assert.equal((await get(`/party-worlds/p_a/${"a".repeat(32)}/v1/missing.js`)).status, 404, "a file the export lacks");
});

test("while exporting, index.html is the wait page and other files are 503", async () => {
  let release!: () => void;
  hold = new Promise((r) => (release = r));
  bases.p_b = "v2";
  const b = live.webPath("p_b")!;
  const page = await get(b);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /refresh|reload|setTimeout/i, "the wait page retries");
  assert.equal(page.headers.get("cache-control"), "no-store");
  release();
  hold = undefined;
  await live.webBuild("p_b", "v2");
  assert.equal((await get(b)).status, 200);
});

test("a failed export is not retried on every visit, and the link falls back", async () => {
  failNext = true;
  bases.p_a = "v3";
  const before = exports;
  const a = live.webPath("p_a")!;
  assert.equal(await live.webBuild("p_a", "v3"), false);
  const page = await get(a);
  assert.equal(page.status, 503, "a clear failure page, not an endless wait");
  await get(a);
  assert.equal(exports, before + 1, "one export, not one per visit");
  assert.equal(live.webPath("p_a"), undefined, "Join world falls back to the image's build");
  failNext = false;
});

test("only the base the world runs and the one before it are served and kept on disk", async () => {
  const dir = (b: string) => join(root, "work", "web", "p_b", b);
  bases.p_b = "v2";
  assert.equal(await live.webBuild("p_b", "v1"), true);
  assert.equal(await live.webBuild("p_b", "v2"), true);
  assert.ok(existsSync(dir("v1")) && existsSync(dir("v2")), "v1 and v2 exported");
  bases.p_b = "v4";
  assert.equal(await live.webBuild("p_b", "v4"), true);
  assert.equal(existsSync(dir("v1")), false, "v1 (two builds back) pruned");
  assert.ok(existsSync(dir("v2")) && existsSync(dir("v4")));
  const n = exports;
  assert.equal((await get(`/party-worlds/p_b/${"b".repeat(32)}/v1/index.html`)).status, 404, "an old base is not exported again");
  assert.equal(exports, n);
  // A stale tab finishing an export late never deletes what the world runs: pruning goes by build order.
  bases.p_b = "v5";
  assert.equal(await live.webBuild("p_b", "v5"), true);
  assert.equal(await live.webBuild("p_b", "v4"), true);
  assert.ok(existsSync(dir("v5")) && existsSync(dir("v4")), "the current and previous builds stay");
  assert.equal(existsSync(dir("v2")), false);
});

test("forget waits for a running export, then drops the party's web builds", async () => {
  let release!: () => void;
  hold = new Promise((r) => (release = r));
  bases.p_b = "v6";
  failNext = false;
  const exporting = live.webBuild("p_b", "v6");
  lr.game = (p: string) => (p === "p_b" ? "old-game" : undefined);
  const forgotten = live.resolve({ partyId: "p_b", gameSlug: "other-game" } as Parameters<LiveWorlds["resolve"]>[0]);
  await new Promise((r) => setTimeout(r, 50));
  const stillThere = existsSync(join(root, "work", "web", "p_b"));
  const keyGone = !keys.has("p_b");
  release();
  assert.ok(stillThere, "the web folder stays while the export runs");
  assert.ok(keyGone, "no new page or export starts meanwhile");
  hold = undefined;
  await exporting;
  await forgotten;
  lr.game = () => undefined;
  assert.equal(keys.has("p_b"), false);
  assert.equal(existsSync(join(root, "work", "web", "p_b")), false, "the party's web folder is gone");
  assert.equal(live.webPath("p_b"), undefined);
});

test("after restarts that failed (their builds stay listed), the base the world runs is still served and kept", async () => {
  // p_c runs v2; v3 and v4 were restarts that rolled back.
  const url = live.webPath("p_c")!;
  assert.match(url, /\/v2\/index\.html$/);
  assert.equal(await live.webBuild("p_c", "v2"), true);
  assert.equal((await get(url)).status, 200, "the running base is served");
  assert.equal((await get(`/party-worlds/p_c/${"c".repeat(32)}/v1/index.html`)).status, 200, "and the one before it");
  assert.equal((await get(`/party-worlds/p_c/${"c".repeat(32)}/v4/index.html`)).status, 404, "a failed restart's build is not");
  assert.ok(existsSync(join(root, "work", "web", "p_c", "v2")), "the running base's export stays on disk");
});

test("after the backoff, the link starts one new export and comes back once it is built", async () => {
  failNext = true;
  bases.p_c = "v3";
  assert.equal(await live.webBuild("p_c", "v3"), false);
  assert.equal(live.webPath("p_c"), undefined, "inside the backoff: no link, no export");
  failNext = false;
  const failed = (live as unknown as { webFailed: Map<string, number> }).webFailed;
  failed.set("p_c/v3", Date.now() - 11 * 60_000);
  const n = exports;
  assert.equal(live.webPath("p_c"), undefined, "the retry starts; the link waits for it");
  assert.equal(live.webPath("p_c"), undefined);
  await live.webBuild("p_c", "v3");
  assert.equal(exports, n + 1, "one export, however often the link is asked for");
  assert.match(live.webPath("p_c") ?? "", /\/v3\/index\.html$/);
});

test("T-96: while a restart is in progress, its new base is served (clients reload into it before the commit)", async () => {
  // Run s9 (50563239206): the restarted world told its clients m3 before LiveReload committed it,
  // the pages moved to m3 and got a 404 that never retries: every friend left the world for good.
  const url = (b: string) => `/party-worlds/p_d/${"d".repeat(32)}/${b}/index.html`;
  assert.equal((await get(url("v2"))).status, 404, "a newer build nobody is restarting onto is not served");
  restarting.p_d = "v2";
  assert.equal(await live.webBuild("p_d", "v2"), true);
  assert.equal((await get(url("v2"))).status, 200, "the base being restarted onto is served");
  assert.equal((await get(url("v1"))).status, 200, "and the base the world still runs");
  restarting.p_d = undefined;
  assert.equal((await get(url("v2"))).status, 404, "a restart that rolled back: its build is not served");
  bases.p_d = "v2";
  assert.equal((await get(url("v2"))).status, 200, "a committed restart: served as the running base");
});
