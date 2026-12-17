// The keyless placeholder: deterministic, palette-correct, every kind.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { PlaceholderProvider } from "../src/providers/placeholder.ts";
import { parseStyle } from "../src/style.ts";
import { KINDS, DEFAULT_SIZE, DEFAULT_TRANSPARENT, type AssetKind, type ProviderRequest } from "../src/types.ts";
import { BIBLE, colourCounts, paletteShare } from "./helpers.ts";

const style = parseStyle(BIBLE);
const req = (kind: AssetKind, seed = 7, subject = "glowing mushroom hero"): ProviderRequest => ({
  kind,
  prompt: subject,
  subject,
  style,
  size: DEFAULT_SIZE[kind],
  transparent: DEFAULT_TRANSPARENT[kind],
  seed,
});

describe("placeholder provider", () => {
  const p = new PlaceholderProvider();

  it("is always available and free", () => {
    assert.equal(p.available(), true);
    assert.equal(p.estimate(), 0);
  });

  for (const kind of KINDS) {
    it(`draws a ${kind} in the style bible palette (only label antialiasing adds other colours)`, async () => {
      const img = await p.generate(req(kind));
      assert.equal(img.provider, "placeholder");
      assert.equal(img.cost, 0);
      const c = await colourCounts(img.bytes);
      assert.deepEqual([c.width, c.height], [DEFAULT_SIZE[kind].width, DEFAULT_SIZE[kind].height]);
      assert.ok(c.opaque > 0, "draws something");
      assert.ok(paletteShare(c) >= 0.9, `${kind}: ${(paletteShare(c) * 100).toFixed(1)}% of opaque pixels are palette colours`);
      if (DEFAULT_TRANSPARENT[kind]) assert.ok(c.transparent > 0, `${kind} has a transparent background`);
      else assert.equal(c.transparent, 0, `${kind} is opaque`);
    });
  }

  it("gives the same bytes for the same request and different ones for another seed", async () => {
    const a = await p.generate(req("style-frame", 11));
    const b = await p.generate(req("style-frame", 11));
    const c = await p.generate(req("style-frame", 12));
    assert.ok(a.bytes.equals(b.bytes));
    assert.ok(!a.bytes.equals(c.bytes));
  });

  it("escapes the label", async () => {
    const img = await p.generate(req("style-frame", 1, `<script>alert("x")</script> & co`));
    assert.ok(img.bytes.length > 100);
  });
});
