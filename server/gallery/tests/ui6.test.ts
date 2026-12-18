// UI-6: "% loved" with a minimum number of ratings, "N friends played" from
// shared parties (accounts only), and the kit families behind the gallery's
// kit chips and Multiplayer shelf.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { GalleryStore, type PublishInput } from "../src/store.ts";
import { LOVED_MIN_RATINGS, lovedScore } from "../src/recipe.ts";
import { isMultiplayerKit, kitFamily, kitOfSoul } from "../src/kits.ts";

const input = (slug: string): PublishInput => ({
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
});

test("loved: percent of 4 and 5 ratings, hidden below the minimum number of ratings", () => {
  assert.equal(LOVED_MIN_RATINGS, 5);
  assert.deepEqual(lovedScore(undefined), { ratings: 0 });
  assert.deepEqual(lovedScore([{ n: 1, notes: [{ fun: 5 }, { fun: 5 }, { fun: 5 }, { fun: 5 }] }]), { ratings: 4 }, "4 ratings: no score yet");
  assert.deepEqual(lovedScore([{ n: 1, notes: [{ fun: 5 }, { fun: 4 }, {}] }, { n: 2, notes: [{ fun: 2 }, { fun: 4 }, { fun: 5 }] }]), { loved: 80, ratings: 5 }, "notes without a fun answer don't count");
  assert.deepEqual(lovedScore([{ n: 1, notes: [{ fun: 1 }, { fun: 2 }, { fun: 3 }, { fun: 3 }, { fun: 1 }, { fun: 4 }] }]), { loved: 17, ratings: 6 });
});

test("friends played: distinct accounts sharing a party with the viewer, never the viewer, never strangers or guests", () => {
  const db = new Database(":memory:");
  const store = new GalleryStore(db, () => Date.UTC(2026, 11, 18, 3));
  // The accounts table belongs to server/auth; the same shape, on the same database.
  db.exec("CREATE TABLE account_members (party_id TEXT NOT NULL, member_id TEXT NOT NULL, account_id TEXT NOT NULL, role TEXT NOT NULL, linked_at INTEGER NOT NULL, PRIMARY KEY (party_id, member_id))");
  const seat = db.prepare("INSERT INTO account_members (account_id, party_id, member_id, role, linked_at) VALUES (?, ?, ?, 'member', 0)");
  seat.run("me", "p1", "m1");
  seat.run("ana", "p1", "m2");
  seat.run("ben", "p1", "m3");
  seat.run("cy", "p2", "m1"); // a party I'm not in
  seat.run("ana", "p3", "m1"); // another party of Ana's: she still counts once
  for (const s of ["caves", "arena", "quiet"]) store.publish(input(s));
  store.countPlay("caves", "a:ana");
  store.countPlay("caves", "a:ben");
  store.countPlay("caves", "a:me");
  store.countPlay("caves", "a:cy");
  store.countPlay("caves", "v:guestcookie000000000");
  store.countPlay("arena", "a:ana");
  // Ana plays arena again on another day: still one friend.
  db.prepare("INSERT INTO gallery_plays (slug, day, viewer) VALUES ('arena', '2026-12-01', 'a:ana')").run();
  const f = store.friendsPlayed("me");
  assert.equal(f.get("caves"), 2, "Ana and Ben; not me, not Cy, not a guest cookie");
  assert.equal(f.get("arena"), 1);
  assert.equal(f.has("quiet"), false);
  assert.equal(store.friendsPlayed("nobody").size, 0, "an account with no parties has no friends");
});

test("friends played: no accounts table means no counts (a gallery without accounts)", () => {
  const store = new GalleryStore(new Database(":memory:"));
  store.publish(input("caves"));
  store.countPlay("caves", "a:ana");
  assert.equal(store.friendsPlayed("me").size, 0);
});

test("kit families: kit slugs first, then genre words; multiplayer kits", () => {
  assert.equal(kitFamily("mp-platformer"), "platformer");
  assert.equal(kitFamily("platformer"), "platformer", "a games/_kits folder name");
  assert.equal(kitFamily("2d-grid-puzzle"), "puzzle");
  assert.equal(kitFamily("3d-racing-game"), "racing");
  assert.equal(kitFamily("2d-rpg"), "adventure");
  assert.equal(kitFamily("mp-open-world"), "open-world");
  assert.equal(kitFamily("tiny", "Co-op platformer"), "platformer");
  assert.equal(kitFamily(undefined, "Arena survivor"), "arena");
  assert.equal(kitFamily(undefined, "Cooking"), undefined);
  assert.equal(isMultiplayerKit("mp-arena"), true);
  assert.equal(isMultiplayerKit("arena"), true);
  assert.equal(isMultiplayerKit("2d-grid-puzzle"), false);
  assert.equal(isMultiplayerKit(undefined), false);
  assert.equal(kitOfSoul("## Build\n\n- **Kit:** `mp-platformer`\n"), "mp-platformer");
  assert.equal(kitOfSoul("no kit line"), undefined);
});
