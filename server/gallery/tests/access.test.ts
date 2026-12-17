/**
 * T-31b: the one view rule (canView) shared by the game page, recipe, plays,
 * reports, frozen builds and /play, and the store's takedown flag and build
 * hashes. The HTTP matrix on the real party server is server/app/tests/gallery-t31b.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { canView, splitPlayTicket, withPlayTicket, type Role, type Viewer } from "../src/access.ts";
import { GalleryStore, TakenDownError, type Published, type PublishInput } from "../src/store.ts";
import { manifestOf } from "../src/routes.ts";

const input = (slug: string, over: Partial<PublishInput> = {}): PublishInput => ({
  slug,
  title: slug,
  pitch: "p",
  tags: [],
  visibility: "public",
  contentLevel: "everyone",
  version: "bp-v1",
  commit: "c1",
  recipe: {},
  publishedBy: "acc-1",
  ...over,
});

function game(over: Partial<Published> = {}): Published {
  const store = new GalleryStore(new Database(":memory:"));
  return { ...store.publish(input("g")), ...over };
}

type Who = "logged-out" | "guest" | "owner" | "admin";
// A "guest" here is a guest of the party that made the game (a maker without an account).
const roleOf: Record<Who, Role | undefined> = { "logged-out": undefined, guest: "maker", owner: "owner", admin: "admin" };
const viewer = (who: Who, over: Partial<Viewer> = {}): Viewer => ({ role: roleOf[who], level: "everyone", ...over });

test("canView matrix: private, link, public, hidden and unpublished for logged-out, guest, owner and admin", () => {
  const base = game();
  const cases: [string, Published, Record<Who, boolean>, Partial<Viewer>?][] = [
    ["private", { ...base, visibility: "private" }, { "logged-out": false, guest: true, owner: true, admin: true }],
    ["link, no key", { ...base, visibility: "link" }, { "logged-out": false, guest: true, owner: true, admin: true }],
    ["link, wrong key", { ...base, visibility: "link" }, { "logged-out": false, guest: true, owner: true, admin: true }, { key: "x".repeat(24) }],
    ["link, its key", { ...base, visibility: "link" }, { "logged-out": true, guest: true, owner: true, admin: true }, { key: base.linkKey }],
    ["public", base, { "logged-out": true, guest: true, owner: true, admin: true }],
    ["hidden by an admin", { ...base, hidden: true }, { "logged-out": false, guest: false, owner: true, admin: true }],
    ["unpublished", { ...base, unpublishedAt: 1 }, { "logged-out": false, guest: false, owner: true, admin: true }],
    ["taken down", { ...base, unpublishedAt: 1, takenDownAt: 1 }, { "logged-out": false, guest: false, owner: true, admin: true }],
  ];
  for (const [name, g, want, extra] of cases) {
    for (const who of Object.keys(want) as Who[]) {
      assert.equal(canView(viewer(who, extra), g).ok, want[who], `${name}, ${who}`);
      assert.equal(canView(viewer(who, extra), g, "bp-v1").ok, want[who], `${name}, ${who}, published version`);
    }
  }
  assert.equal(canView(viewer("logged-out"), undefined).ok, false);
});

test("canView versions: a link game's strangers get only published versions, a public game's any build, the party any build", () => {
  const g = game({ visibility: "link" });
  const k = { key: g.linkKey };
  assert.equal(canView(viewer("logged-out", k), g, "bp-v1").ok, true);
  assert.equal(canView(viewer("logged-out", k), g, "bp-v2").ok, false, "a newer party build nobody published");
  assert.equal(canView(viewer("logged-out", k), g, "").ok, false, "the party's current, unversioned build");
  assert.equal(canView(viewer("logged-out"), game(), "bp-v2").ok, true, "public: the party's playtest links work for guests");
  assert.equal(canView(viewer("guest"), g, "bp-v2").ok, true);
  assert.equal(canView(viewer("owner"), g, "").ok, true);
});

test("canView content level: a default viewer can't open teen or mature games; an explicit level can", () => {
  const mature = game({ contentLevel: "mature" });
  const teen = game({ contentLevel: "teen" });
  assert.deepEqual(canView(viewer("logged-out"), mature), { ok: false, why: "level" });
  assert.deepEqual(canView(viewer("logged-out"), teen, "bp-v1"), { ok: false, why: "level" });
  assert.deepEqual(canView(viewer("logged-out", { level: "teen" }), mature), { ok: false, why: "level" });
  assert.equal(canView(viewer("logged-out", { level: "teen" }), teen).ok, true);
  assert.equal(canView(viewer("logged-out", { level: "mature" }), mature).ok, true);
  // A private mature game is a 404 first: the level must not tell a stranger it exists.
  assert.deepEqual(canView(viewer("logged-out"), { ...mature, visibility: "private" }), { ok: false, why: "not-found" });
  // The people who made it see their own game.
  assert.equal(canView(viewer("guest"), mature).ok, true);
  assert.equal(canView(viewer("owner"), mature).ok, true);
});

test("takedown: an admin's takedown blocks the host's republish until an admin clears it", () => {
  const store = new GalleryStore(new Database(":memory:"));
  store.publish(input("caves"));
  const key = store.get("caves")!.buildKey;
  store.takeDown("caves");
  const down = store.get("caves")!;
  assert.ok(down.unpublishedAt !== undefined && down.takenDownAt !== undefined);
  assert.notEqual(down.buildKey, key, "old build URLs stop working");
  assert.throws(() => store.publish(input("caves", { version: "bp-v2" })), TakenDownError);
  assert.equal(store.get("caves")!.unpublishedAt !== undefined, true, "still down");
  // A host's own unpublish is not a takedown.
  store.publish(input("own"));
  store.unpublish("own");
  assert.equal(store.publish(input("own")).unpublishedAt, undefined);
  // The admin clears it; the host may publish again.
  store.clearTakedown("caves");
  assert.equal(store.publish(input("caves")).unpublishedAt, undefined);
});

test("takedown: a database made before the flag gets the column", () => {
  const sqlite = new Database(":memory:");
  sqlite.exec(`CREATE TABLE gallery_games (slug TEXT PRIMARY KEY, title TEXT NOT NULL, pitch TEXT NOT NULL, tags TEXT NOT NULL, genre TEXT, visibility TEXT NOT NULL,
    content_level TEXT NOT NULL, version TEXT NOT NULL, commit_sha TEXT NOT NULL, versions TEXT NOT NULL, link_key TEXT NOT NULL, build_key TEXT NOT NULL, cover TEXT,
    recipe TEXT NOT NULL, published_by TEXT NOT NULL, published_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, unpublished_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0, plays INTEGER NOT NULL DEFAULT 0)`);
  const store = new GalleryStore(sqlite);
  store.publish(input("old"));
  store.takeDown("old");
  assert.throws(() => store.publish(input("old")), TakenDownError);
});

test("build hashes: recorded per version at publish; any changed byte changes the hash", () => {
  const a = manifestOf(new Map([["index.html", Buffer.from("<p>v1</p>")], ["game.pck", Buffer.from([1, 2, 3])]]));
  assert.deepEqual(Object.keys(a.files), ["game.pck", "index.html"]);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  const b = manifestOf(new Map([["index.html", Buffer.from("<p>v1</p>")], ["game.pck", Buffer.from([1, 2, 4])]]));
  assert.notEqual(a.hash, b.hash);
  assert.equal(a.files["index.html"], b.files["index.html"]);
  const store = new GalleryStore(new Database(":memory:"));
  store.publish(input("h", { build: a }));
  assert.deepEqual(store.get("h")!.versions[0]!.build, a);
});

test("T-32a play links: adds the ticket to same-site play links only, once", () => {
    assert.equal(withPlayTicket("/play/g--v2/", "bpt1.a.b"), "/play/g--v2/_t/bpt1.a.b/");
    assert.equal(withPlayTicket("/play/g", "T"), "/play/g/_t/T/");
    assert.equal(withPlayTicket("/play/g/index.html?x=1#h", "T"), "/play/g/_t/T/index.html?x=1#h");
    assert.equal(withPlayTicket("https://bp.example/play/g/", "T", "https://bp.example"), "https://bp.example/play/g/_t/T/");
    assert.equal(withPlayTicket("https://evil.example/play/g/", "T", "https://bp.example"), "https://evil.example/play/g/", "never to another site");
    assert.equal(withPlayTicket("//evil.example/play/g/", "T"), "//evil.example/play/g/");
    assert.equal(withPlayTicket("https://x.pages.dev/smoke/", "T"), "https://x.pages.dev/smoke/");
    assert.equal(withPlayTicket("/play/g/_t/OLD/", "T"), "/play/g/_t/OLD/");
    assert.equal(withPlayTicket("/gallery/g", "T"), "/gallery/g");
});

test("T-32a play links: splits the ticket off the path", () => {
    assert.deepEqual(splitPlayTicket(["g--v2", "_t", "T", "index.html"]), { segments: ["g--v2", "index.html"], ticket: "T" });
    assert.deepEqual(splitPlayTicket(["g", "_t", "T"]), { segments: ["g"], ticket: "T" });
    assert.deepEqual(splitPlayTicket(["g", "index.html"]), { segments: ["g", "index.html"], ticket: "" });
    assert.deepEqual(splitPlayTicket(["g", "_t"]), { segments: ["g", "_t"], ticket: "" });
});

test("T-32a: a republish that narrows visibility or raises the level retires the old file URLs (build key)", () => {
  const store = new GalleryStore(new Database(":memory:"));
  const k0 = store.publish(input("vis", { visibility: "public" })).buildKey;
  assert.equal(store.publish(input("vis", { visibility: "public", version: "bp-v3" })).buildKey, k0, "same audience: same key");
  const k1 = store.publish(input("vis", { visibility: "link" })).buildKey;
  assert.notEqual(k1, k0, "public to link-only");
  const k2 = store.publish(input("vis", { visibility: "private" })).buildKey;
  assert.notEqual(k2, k1, "link-only to private");
  assert.equal(store.publish(input("vis", { visibility: "public" })).buildKey, k2, "widening keeps the key");
  const k3 = store.publish(input("vis", { visibility: "public", contentLevel: "mature" })).buildKey;
  assert.notEqual(k3, k2, "a higher content level");
  assert.equal(store.get("vis")!.buildKey, k3, "stored");
});
