/**
 * UI-8 on the real party server: friends browse the free library (filters,
 * search, previews), pin an asset to the Board ("Start from this") where it
 * takes votes like any card, and ask for a change ("Change these things"):
 * before there is a game it is an idea card on the asset, with a game it is a
 * task for the Asset Scout through the call-out path. Bad changes get a
 * friendly reason; an edit needs an image key. Members only, except the
 * public previews. No library on the server: 503, never a crash.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CalloutRequest } from "@buildparty/protocol";
import { Catalog } from "../../assets/catalog/catalog.ts";
import { fixtureCatalog } from "../../assets/catalog/tests/helpers.ts";
import { StubBuddyGateway, type CalloutResult } from "../src/buddy.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

let app: PartyServer;
let base = "";
let libraryOn = true;
let partyId = "";
let hostToken = "";
let benToken = "";
let catalog: Catalog;
const friends: Friend[] = [];
const callouts: { memberId: string; req: CalloutRequest }[] = [];

class CalloutBuddies extends StubBuddyGateway {
  async onCallout(memberId: string, req: CalloutRequest): Promise<CalloutResult> {
    callouts.push({ memberId, req });
    return { ok: true, callout: { id: `co_${callouts.length}`, memberId, text: req.text, chips: [], status: "asking", at: 1 } as never };
  }
}

const get = async (b: string, path: string, token?: string) => {
  const r = await fetch(b + path, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, type, json: (type.includes("json") ? await r.json() : undefined) as any, bytes: type.startsWith("image/") ? Buffer.from(await r.arrayBuffer()) : undefined };
};

before(async () => {
  const { store, index } = await fixtureCatalog();
  catalog = new Catalog(index, store);
  const root = mkdtempSync(join(tmpdir(), "bp-library-app-"));
  const web = join(root, "web");
  mkdirSync(web, { recursive: true });
  writeFileSync(join(web, "index.html"), "<!doctype html><title>BuildParty</title>");
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), webDir: web });
  base = `http://127.0.0.1:${config.port}`;
  app = createPartyServer(config, { games: null, library: async () => (libraryOn ? catalog : undefined), buddies: () => new CalloutBuddies() });
  await app.listen();
  const p = (await postJson(base, "/parties", { hostName: "Ana" })).json;
  partyId = p.partyId;
  hostToken = p.hostToken;
  friends.push(await (await Friend.join(`ws://127.0.0.1:${config.port}`, partyId, { hostToken })).ready());
  const ben = await (await Friend.join(`ws://127.0.0.1:${config.port}`, partyId, { inviteToken: p.inviteToken, name: "Ben" })).ready();
  friends.push(ben);
  benToken = ben.welcome!.memberToken;
});

after(async () => {
  for (const f of friends) await f.room.leave().catch(() => undefined);
  await app?.close();
});

test("browse: members see the free library with facets; filters and search narrow it; strangers can't", async () => {
  const all = await get(base, `/parties/${partyId}/library`, benToken);
  assert.equal(all.status, 200);
  assert.ok(all.json.total >= 8);
  assert.equal(all.json.editAvailable, false, "no image key in tests");
  assert.ok(all.json.facets.kinds.length >= 2);
  const models = await get(base, `/parties/${partyId}/library?kind=3d&style=low-poly`, hostToken);
  assert.ok(models.json.items.length > 0 && models.json.items.every((i: { kind: string; styleTags: string[] }) => i.kind === "3d" && i.styleTags.includes("low-poly")));
  const cc0 = await get(base, `/parties/${partyId}/library?licence=A`, benToken);
  assert.ok(cc0.json.items.every((i: { licenceClass: string }) => i.licenceClass === "A"));
  const slime = await get(base, `/parties/${partyId}/library?q=slime`, benToken);
  assert.match(slime.json.items[0].id, /slime/i);
  assert.equal((await get(base, `/parties/${partyId}/library`)).status, 403);
  assert.equal((await get(base, `/parties/${partyId}/library`, "nope")).status, 403);
  assert.equal((await get(base, `/parties/p_missing/library`, benToken)).status, 404);
});

test("item and preview: a model's material colours; previews are public pictures, refused assets 404", async () => {
  const model = catalog.filter({ kind: "3d", format: ["glb"] })[0]!;
  const it = await get(base, `/parties/${partyId}/library/item?id=${encodeURIComponent(model.id)}`, benToken);
  assert.equal(it.status, 200);
  assert.equal(it.json.item.id, model.id);
  assert.ok(Array.isArray(it.json.colours));
  const withPreview = catalog.filter({}).find((c) => c.preview)!;
  const pv = await get(base, `/library/preview?id=${encodeURIComponent(withPreview.id)}`);
  assert.equal(pv.status, 200);
  assert.match(pv.type, /^image\/(png|jpeg)/);
  assert.ok(pv.bytes!.length > 8);
  assert.equal((await get(base, `/library/preview?id=${encodeURIComponent("community/nc-pack/robot")}`)).status, 404);
  assert.equal((await get(base, `/library/preview?id=..%2F..%2Fetc`)).status, 404);
  assert.equal((await get(base, `/parties/${partyId}/library/item?id=nope`, benToken)).status, 404);
});

test("pin: Start from this puts an asset card on the Board with its picture and links; friends vote on it; pinning twice reuses it", async () => {
  const pick = catalog.filter({}).find((c) => c.preview && c.licenceClass === "A")!;
  const r = await postJson(base, `/parties/${partyId}/library/pin`, { id: pick.id }, { authorization: `Bearer ${benToken}` });
  assert.equal(r.status, 201);
  const ana = friends[0]!;
  const card = await until(() => ana.board?.cards.find((c) => c.id === r.json.cardId), "pinned card on Ana's Board");
  assert.equal(card.kind, "asset");
  assert.equal(card.authorId, friends[1]!.welcome!.memberId);
  assert.deepEqual(card.links?.find((l) => l.kind === "asset"), { kind: "asset", value: pick.id });
  assert.match(card.imageUrl ?? "", /\/library\/preview\?id=/);
  assert.match(card.oneLine, /^Start from this/);
  ana.send({ type: "vote", cardId: card.id, value: 1 });
  await until(() => friends[1]!.board?.cards.find((c) => c.id === card.id)?.votes[ana.welcome!.memberId] === 1, "Ana's vote on the asset");
  const again = await postJson(base, `/parties/${partyId}/library/pin`, { id: pick.id }, { authorization: `Bearer ${hostToken}` });
  assert.equal(again.status, 200);
  assert.equal(again.json.cardId, card.id);
  assert.equal((await postJson(base, `/parties/${partyId}/library/pin`, { id: "community/nc-pack/robot" }, { authorization: `Bearer ${benToken}` })).status, 404);
  assert.equal((await postJson(base, `/parties/${partyId}/library/pin`, { id: pick.id })).status, 403);
});

test("change: before a game it is an idea card on the asset; with a game it is a task the call-out way; bad changes and keyless edits are refused", async () => {
  const model = catalog.filter({ kind: "3d", format: ["glb"] })[0]!;
  const auth = { authorization: `Bearer ${benToken}` };
  const bad = await postJson(base, `/parties/${partyId}/library/change`, { id: model.id, change: { type: "edit", prompt: "make it a knight" } }, auth);
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /image generation key/);
  assert.equal((await postJson(base, `/parties/${partyId}/library/change`, { id: model.id, change: { type: "recolour", swaps: [] } }, auth)).status, 400);

  const idea = await postJson(base, `/parties/${partyId}/library/change`, { id: model.id, change: { type: "recolour", swaps: [{ from: "#ffffff", to: "#ff8800" }] }, note: "fiery" }, auth);
  assert.equal(idea.status, 201);
  assert.equal(idea.json.where, "board");
  const card = await until(() => friends[0]!.board?.cards.find((c) => c.id === idea.json.cardId), "idea card");
  assert.equal(card.kind, "idea");
  assert.match(card.title, /^Recolour /);
  assert.ok(card.links?.some((l) => l.kind === "asset" && l.value === model.id));
  assert.equal(callouts.length, 0);

  const room = (await app.ensureRoom(partyId))!;
  assert.ok(room.act("setGameSlug", { slug: "crate-dash" }).ok);
  const sprite = catalog.filter({ kind: "2d", format: ["png"] })[0]!;
  const task = await postJson(base, `/parties/${partyId}/library/change`, { id: model.id, change: { type: "swap", to: sprite.id } }, auth);
  assert.equal(task.status, 202);
  assert.equal(task.json.where, "task");
  assert.equal(callouts.length, 1);
  assert.equal(callouts[0]!.memberId, friends[1]!.welcome!.memberId);
  assert.match(callouts[0]!.req.text, new RegExp(`^Swap .*library asset ${model.id.replace(/[/.]/g, "\\$&")}.*library asset ${sprite.id.replace(/[/.]/g, "\\$&")}`));
});

test("no library on this server: the browser says so (503) and nothing breaks", async () => {
  libraryOn = false;
  try {
    const r = await get(base, `/parties/${partyId}/library`, hostToken);
    assert.equal(r.status, 503);
    assert.equal(r.json.code, "no-library");
    assert.equal((await postJson(base, `/parties/${partyId}/library/pin`, { id: "kenney/x/y" }, { authorization: `Bearer ${hostToken}` })).status, 503);
    assert.equal((await get(base, `/library/preview?id=kenney/x/y`)).status, 404);
  } finally {
    libraryOn = true;
  }
});
