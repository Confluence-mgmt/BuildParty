// The chosen kit must map to an existing vendored Summer template that runs on
// our stock Godot (vendor/summer/TEMPLATES.md, vendor/sources.json).
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GENRES, KITS, kitFor } from "../src/kits.ts";
import { REPO_ROOT } from "../src/paths.ts";

const templates = readFileSync(join(REPO_ROOT, "vendor/summer/TEMPLATES.md"), "utf8");
const sources = JSON.parse(readFileSync(join(REPO_ROOT, "vendor/sources.json"), "utf8")).sources as { name: string }[];

function row(slug: string): string[] | undefined {
  const line = templates.split("\n").find((l) => l.startsWith(`| \`${slug}\` |`));
  return line?.split("|").map((c) => c.trim());
}

describe("kits", () => {
  for (const kit of KITS) {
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
