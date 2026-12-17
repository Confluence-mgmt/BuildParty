// The chosen kit must map to an existing vendored Summer template that runs on
// our stock Godot (vendor/summer/TEMPLATES.md, vendor/sources.json).
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GENRES, KITS, kitFolder, kitFor, kitOptions } from "../src/kits.ts";
import { REPO_ROOT } from "../src/paths.ts";

const templates = readFileSync(join(REPO_ROOT, "vendor/summer/TEMPLATES.md"), "utf8");
const sources = JSON.parse(readFileSync(join(REPO_ROOT, "vendor/sources.json"), "utf8")).sources as { name: string }[];

function row(slug: string): string[] | undefined {
  const line = templates.split("\n").find((l) => l.startsWith(`| \`${slug}\` |`));
  return line?.split("|").map((c) => c.trim());
}

describe("kits", () => {
  for (const kit of KITS.filter((k) => k.policy === "multiplayer")) {
    it(`${kit.slug} is a shared-world kit built on a working Summer template`, () => {
      assert.ok(existsSync(join(REPO_ROOT, kitFolder(kit)!, "project.godot")), `${kitFolder(kit)}/project.godot exists`);
      assert.ok(existsSync(join(REPO_ROOT, kitFolder(kit)!, "KIT.md")), "KIT.md documents the changes");
      assert.ok(kit.base, "names the template it was copied from");
      const r = row(kit.base!);
      assert.ok(r, `${kit.base} listed in TEMPLATES.md`);
      assert.match(r![3], /^yes/, "base works on stock Godot 4.8");
      assert.match(r![4], /^(yes|same as 4\.8)/, "base works on pinned Godot 4.6.3");
    });
  }

  it("party genres get a shared-world kit first; solo play keeps the template", () => {
    for (const g of GENRES.filter((x) => x.partyKit)) {
      assert.equal(kitFor(g.id, { party: true })?.policy, "multiplayer", g.id);
      assert.notEqual(kitFor(g.id)?.policy, "multiplayer", `${g.id} solo`);
      assert.ok(kitOptions(g.id, { party: true }).length >= 2, `${g.id} still offers the solo template`);
    }
  });

  for (const kit of KITS.filter((k) => k.policy !== "multiplayer")) {
    it(`${kit.slug} is a working vendored Summer template`, () => {
      const r = row(kit.slug);
      assert.ok(r, `${kit.slug} listed in TEMPLATES.md`);
      assert.match(r![3], /^yes/, "works on stock Godot 4.8");
      assert.match(r![4], /^(yes|same as 4\.8)/, "works on pinned Godot 4.6.3");
      assert.equal(r![5], kit.policy, "policy matches TEMPLATES.md");
      assert.ok(sources.some((s) => s.name === `summer-template-${kit.slug}`), "pinned in vendor/sources.json");
    });
  }

  it("every genre maps to a kit", () => {
    for (const g of GENRES) assert.ok(kitFor(g.id), g.id);
  });

  it("kit labels never name a commercial game", async () => {
    const { findIp } = await import("../src/guard.ts");
    for (const k of KITS) assert.equal(findIp(`${k.label} ${k.camera} ${k.controls}`), null, k.slug);
  });
});
