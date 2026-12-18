/**
 * T-52b acceptance: the licence check inside PublishChecks. Class C (Fab,
 * Mixamo, paid, a friend's upload) and class X never reach the gallery, a
 * class B line needs its credit, unlisted library files are refused, and each
 * issue names the asset and the fix. No model is called for a refused game.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublishChecks, FakeSafetyClassifier, licenceIssues, privateOnly, relay, type PublishCheckInput } from "../src/index.ts";
import { png } from "./helpers.ts";

const lib = (o: Record<string, unknown>) => ({
  kind: "2d",
  source: "kenney",
  pack: "tiny-dungeon",
  format: "png",
  author: "Kenney",
  pageUrl: "https://kenney.nl/assets/tiny-dungeon",
  sha256: "0".repeat(64),
  importedAt: "2026-12-17T00:00:00.000Z",
  ...o,
});

const barrel = lib({ id: "kenney/tiny-dungeon/barrel", name: "barrel", file: "assets/library/kenney/tiny-dungeon/barrel.png", files: ["assets/library/kenney/tiny-dungeon/barrel.png"], spdx: "CC0-1.0", licenceClass: "A", credit: '"barrel" by Kenney, https://kenney.nl/assets/tiny-dungeon, CC0-1.0' });
const rock = lib({ id: "community/rocks/rock", name: "rock", source: "community", pack: "rocks", author: "Sam Painter", file: "assets/library/community/rocks/rock.png", files: ["assets/library/community/rocks/rock.png"], spdx: "CC-BY-4.0", licenceClass: "B", credit: '"rock" by Sam Painter, https://example.org/rock, CC-BY-4.0' });
const knight = lib({ id: "upload/ana/knight", name: "knight.glb", source: "upload", pack: "ana", format: "glb", author: "Ana", file: "assets/uploads/knight.glb", files: ["assets/uploads/knight.glb"], spdx: "LicenseRef-User-Upload", licenceClass: "C", credit: "knight.glb, uploaded by Ana (private only)" });

function game(files: Record<string, string | Buffer>, library: unknown[] | undefined): PublishCheckInput {
  const all: Record<string, string | Buffer> = { ".buildparty/GameSoul.md": "# Glow Garden\nA cozy platformer.", ...files };
  if (library) all[".buildparty/assets.json"] = JSON.stringify({ version: 1, assets: [], library });
  return {
    gameId: "glow-garden",
    version: "bp-v1",
    title: "Glow Garden",
    pitch: "Grow glowing mushrooms.",
    tags: [],
    contentLevel: "everyone",
    files: Object.keys(all),
    read: (p) => (p in all ? Buffer.from(all[p]!) : undefined),
    publisherId: "a_ana",
  };
}

const GLB = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(16)]);

test("publishing with a class C asset is refused with a friendly reason, and no model runs", async () => {
  const fake = new FakeSafetyClassifier([]);
  const r = await createPublishChecks({ classifier: fake, known: new Set() }).run(game({ "assets/uploads/knight.glb": GLB, "assets/uploads/knight.glb.import": "[remap]\n" }, [knight]));
  assert.equal(r.pass, false);
  assert.equal(r.issues.length, 1, JSON.stringify(r.issues));
  const i = r.issues[0]!;
  assert.equal(i.category, "licence");
  assert.equal(i.field, "assets/uploads/knight.glb");
  assert.match(i.message, /"knight\.glb" is an asset a friend uploaded/);
  assert.match(i.message, /private only: it can't go in the gallery or into remixes/);
  assert.match(i.fix, /Swap it for a free library asset/);
  assert.match(i.fix, /keep the game private/);
  assert.equal(fake.textCalls.length + fake.imageCalls.length, 0, "no model spend on a game that can't go out");
  assert.match(relay(r), /Not published yet[\s\S]*knight\.glb/);
});

test("Fab, Mixamo and paid lines are class C too, by their licence even when the class was edited", () => {
  for (const [spdx, words] of [
    ["LicenseRef-Fab-Standard", "a Fab asset"],
    ["LicenseRef-Mixamo", "a Mixamo asset"],
    ["LicenseRef-Paid", "a paid or private asset"],
  ] as const) {
    const asC = licenceIssues(...files(game({}, [lib({ id: "x/y/z", name: "hero", file: "assets/library/x/y/hero.glb", spdx, licenceClass: "C", credit: "hero" })])));
    assert.equal(asC[0]?.kind, "C", spdx);
    assert.match(asC[0]!.message, new RegExp(words));
    // Someone edits the class to A by hand: the licence still says private.
    const edited = licenceIssues(...files(game({}, [lib({ id: "x/y/z", name: "hero", file: "assets/library/x/y/hero.glb", spdx, licenceClass: "A", credit: "hero" })])));
    assert.equal(edited[0]?.kind, "C", `${spdx} edited to A`);
  }
});

function files(g: PublishCheckInput): [string[], PublishCheckInput["read"]] {
  return [g.files, g.read];
}

test("class X that slipped in is refused: refused class, edited licence, mismatched class, unlisted library file", () => {
  const nc = licenceIssues(...files(game({}, [lib({ id: "a/b/nc", name: "nc tree", file: "assets/library/a/b/tree.png", spdx: "CC-BY-NC-4.0", licenceClass: "A", credit: "tree" })])));
  assert.equal(nc[0]?.kind, "X");
  assert.match(nc[0]!.message, /"nc tree" is listed as CC-BY-NC-4.0, which is non-commercial/);
  assert.match(nc[0]!.fix, /CC0 works everywhere/);

  const x = licenceIssues(...files(game({}, [lib({ id: "a/b/x", name: "bad", file: "assets/library/a/b/x.png", spdx: "NOASSERTION", licenceClass: "X", credit: "" })])));
  assert.equal(x[0]?.kind, "X");
  assert.match(x[0]!.message, /licence we can't share \(refused\)/);

  const none = licenceIssues(...files(game({}, [lib({ id: "a/b/n", name: "none", file: "assets/library/a/b/n.png", spdx: "CC0-1.0", credit: "n" })])));
  assert.match(none[0]!.message, /no licence class/);

  // CC-BY claimed as class A would drop a required credit.
  const mismatch = licenceIssues(...files(game({}, [{ ...rock, licenceClass: "A" }])));
  assert.equal(mismatch[0]?.kind, "X");
  assert.match(mismatch[0]!.message, /doesn't match its class A/);

  const stray = licenceIssues(...files(game({ "assets/library/kenney/tiny-dungeon/barrel.png": png(), "assets/library/kenney/tiny-dungeon/extra.png": png(), "assets/library/kenney/tiny-dungeon/barrel.png.import": "[remap]\n" }, [barrel])));
  assert.deepEqual(stray.map((i) => i.field), ["assets/library/kenney/tiny-dungeon/extra.png"]);
  assert.match(stray[0]!.message, /not in the game's asset list, so its licence is unknown/);
});

test("an upload not in the asset list is still class C; an unreadable manifest fails closed", () => {
  const r = licenceIssues(...files(game({ "assets/uploads/song.ogg": Buffer.from("OggS....") }, undefined)));
  assert.equal(r.length, 1);
  assert.equal(r[0]!.kind, "C");
  assert.match(r[0]!.message, /"song\.ogg" is an asset a friend uploaded/);
  assert.equal(privateOnly(...files(game({ "assets/uploads/song.ogg": Buffer.from("OggS") }, undefined))), true);

  const g = game({}, []);
  const bad = { ...g, files: [...g.files], read: (p: string) => (p === ".buildparty/assets.json" ? Buffer.from("{oops") : g.read(p)) };
  const out = licenceIssues(bad.files, bad.read);
  assert.equal(out[0]?.kind, "check");
  assert.equal(out[0]?.field, ".buildparty/assets.json");
});

test("class B needs its credit line; class A and B with credits pass the licence check and go on to the model", async () => {
  const noCredit = licenceIssues(...files(game({}, [{ ...rock, credit: "  " }])));
  assert.equal(noCredit[0]?.kind, "B");
  assert.match(noCredit[0]!.message, /"rock" is CC-BY-4.0 and needs a credit line/);

  const g = game({ "assets/library/kenney/tiny-dungeon/barrel.png": png(), "assets/library/kenney/tiny-dungeon/barrel.png.import": "[remap]\n", "assets/library/community/rocks/rock.png": png() }, [barrel, rock]);
  assert.deepEqual(licenceIssues(g.files, g.read), []);
  assert.equal(privateOnly(g.files, g.read), false);
  const fake = new FakeSafetyClassifier([]);
  const r = await createPublishChecks({ classifier: fake, known: new Set() }).run(g);
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  assert.ok(fake.imageCalls.flat().length >= 2, "library pictures still get the content check");
  // A game with no asset list at all has nothing to refuse.
  assert.deepEqual(licenceIssues(...files(game({ "art/hero.png": png() }, undefined))), []);
});

test("review fix: an upload's line relabelled as CC0 is still class C, and folder case doesn't hide uploads or library files", () => {
  const relabelled = { ...knight, licenceClass: "A", spdx: "CC0-1.0", source: "kenney" };
  const r = licenceIssues(...files(game({ "assets/uploads/knight.glb": GLB }, [relabelled])));
  assert.deepEqual(r.map((i) => [i.field, i.kind]), [["assets/uploads/knight.glb", "C"]]);
  // Only the file, relabelled line gone: still C. Odd case: still C.
  assert.equal(licenceIssues(...files(game({ "Assets/Uploads/knight.glb": GLB }, []))).at(0)?.kind, "C");
  assert.equal(licenceIssues(...files(game({ "ASSETS/library/x/y.png": png() }, []))).at(0)?.kind, "X");
});
