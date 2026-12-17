import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { GalleryStore, type PublishInput } from "../src/store.ts";
import { escapeHtml, injectMeta } from "../src/meta.ts";

function make(t0 = Date.UTC(2026, 11, 17, 10)) {
  let t = t0;
  const store = new GalleryStore(new Database(":memory:"), () => t);
  return { store, tick: (ms: number) => (t += ms) };
}
const input = (slug: string, over: Partial<PublishInput> = {}): PublishInput => ({
  slug,
  title: slug,
  pitch: `pitch of ${slug}`,
  tags: [],
  visibility: "public",
  contentLevel: "everyone",
  version: "bp-v1",
  commit: "c1",
  recipe: {},
  publishedBy: "acc-1",
  ...over,
});

test("publish, republish and unpublish keep keys, versions and plays", () => {
  const { store, tick } = make();
  const a = store.publish(input("caves"));
  assert.equal(a.versions.length, 1);
  assert.ok(a.linkKey.length >= 20 && a.buildKey.length >= 20);
  store.countPlay("caves", "v1");
  tick(1000);
  const b = store.publish(input("caves", { version: "bp-v2", commit: "c2", title: "Caves 2" }));
  assert.equal(b.linkKey, a.linkKey);
  assert.equal(b.buildKey, a.buildKey);
  assert.equal(b.publishedAt, a.publishedAt, "a republish keeps the first publish date");
  assert.deepEqual(b.versions.map((v) => v.version), ["bp-v1", "bp-v2"]);
  assert.equal(b.plays, 1);
  store.unpublish("caves");
  assert.equal(store.isLive("caves"), false);
  assert.deepEqual(store.listPublic().map((g) => g.slug), []);
  tick(1000);
  const c = store.publish(input("caves", { version: "bp-v2", commit: "c2" }));
  assert.equal(c.unpublishedAt, undefined);
  assert.ok(c.publishedAt > a.publishedAt, "publishing again after an unpublish is a new publish date");
});

test("the public list: visibility, hidden, levels, genre, search and sorts", () => {
  const { store, tick } = make();
  store.publish(input("a-public", { genre: "Platformer", title: "Glow caves" }));
  tick(10);
  store.publish(input("b-link", { visibility: "link" }));
  store.publish(input("c-private", { visibility: "private" }));
  tick(10);
  store.publish(input("d-teen", { contentLevel: "teen", genre: "Arena", pitch: "100% fun_ with friends" }));
  tick(10);
  store.publish(input("e-hidden"));
  store.setHidden("e-hidden", true);
  assert.deepEqual(store.listPublic().map((g) => g.slug), ["a-public"]);
  assert.deepEqual(store.listPublic({ level: "teen" }).map((g) => g.slug), ["d-teen", "a-public"]);
  assert.deepEqual(store.listPublic({ level: "mature", genre: "arena" }).map((g) => g.slug), ["d-teen"]);
  assert.deepEqual(store.listPublic({ level: "mature", q: "GLOW" }).map((g) => g.slug), ["a-public"]);
  assert.deepEqual(store.listPublic({ level: "mature", q: "100%" }).map((g) => g.slug), ["d-teen"]);
  assert.deepEqual(store.listPublic({ level: "mature", q: "%" }).map((g) => g.slug), ["d-teen"], "% is a literal, not a wildcard");
  assert.deepEqual(store.listPublic({ level: "mature", q: "_" }).map((g) => g.slug), ["d-teen"]);
  store.countPlay("a-public", "x");
  assert.deepEqual(store.listPublic({ level: "mature", sort: "plays" }).map((g) => g.slug), ["a-public", "d-teen"]);
  assert.deepEqual(store.genres(), ["Arena", "Platformer"]);
  store.setHidden("e-hidden", false);
  assert.equal(store.listPublic().length, 2);
});

test("plays count once per viewer per game per day", () => {
  const { store, tick } = make();
  store.publish(input("caves"));
  assert.equal(store.countPlay("caves", "v1"), true);
  assert.equal(store.countPlay("caves", "v1"), false);
  assert.equal(store.countPlay("caves", "v2"), true);
  tick(24 * 3600_000);
  assert.equal(store.countPlay("caves", "v1"), true);
  assert.equal(store.get("caves")!.plays, 3);
});

test("meta tags are escaped and replace the title", () => {
  const html = "<html><head><title>BuildParty</title></head><body></body></html>";
  const out = injectMeta(html, { title: 'Caves "<script>"', description: "a & b", image: "https://x.test/c.png", url: "https://x.test/gallery/caves" });
  assert.match(out, /<title>Caves &quot;&lt;script&gt;&quot;<\/title>/);
  assert.match(out, /<meta property="og:image" content="https:\/\/x.test\/c.png">/);
  assert.match(out, /<meta name="twitter:card" content="summary_large_image">/);
  assert.ok(!out.includes("<script>"));
  assert.equal(escapeHtml(`'`), "&#39;");
});

test("meta: $-patterns in a title or pitch stay literal text", () => {
  const out = injectMeta("<html><head><title>x</title></head><body></body></html>", { title: "Cash $' and $` and $&", description: "pay $' now $&" });
  assert.match(out, /<title>Cash \$&#39; and \$` and \$&amp;<\/title>/);
  assert.match(out, /<meta property="og:description" content="pay \$&#39; now \$&amp;">/);
  assert.equal(out.match(/<\/head>/g)?.length, 1);
  assert.ok(out.endsWith("<body></body></html>"));
});

test("the build key rotates when a game narrows, is unpublished or is hidden, and survives widening", () => {
  const { store } = make();
  const first = store.publish(input("caves")).buildKey;
  store.setVisibility("caves", "public");
  assert.equal(store.get("caves")!.buildKey, first, "same visibility: same key");
  store.setVisibility("caves", "link");
  const second = store.get("caves")!.buildKey;
  assert.notEqual(second, first, "public to link narrows: new key");
  store.setVisibility("caves", "public");
  assert.equal(store.get("caves")!.buildKey, second, "widening keeps the key");
  store.setVisibility("caves", "private");
  const third = store.get("caves")!.buildKey;
  assert.notEqual(third, second);
  store.setHidden("caves", true);
  const fourth = store.get("caves")!.buildKey;
  assert.notEqual(fourth, third);
  store.setHidden("caves", false);
  assert.equal(store.get("caves")!.buildKey, fourth);
  store.unpublish("caves");
  assert.notEqual(store.get("caves")!.buildKey, fourth);
  assert.equal(store.get("caves")!.linkKey, store.publish(input("caves")).linkKey, "the share link key is kept");
});
