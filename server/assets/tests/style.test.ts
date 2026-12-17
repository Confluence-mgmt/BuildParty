import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { buildPrompt, parseStyle, seedFrom, slugify, styleHash } from "../src/style.ts";
import { BIBLE, PALETTE } from "./helpers.ts";

describe("style bible", () => {
  it("parses T-06's style-bible.md", () => {
    const s = parseStyle(BIBLE);
    assert.equal(s.name, "Glow Caves");
    assert.equal(s.look, "Glowing pixel caves");
    assert.deepEqual(s.palette.map((p) => p.hex), PALETTE);
    assert.equal(s.palette[0].role, "cave background");
    assert.deepEqual(s.dont, ["No gradients"]);
  });

  it("falls back to every hex code when the palette section is hand-edited", () => {
    const s = parseStyle("# Style bible: X\n\nColours: #112233 and #aabbcc, then #112233 again.\n");
    assert.deepEqual(s.palette.map((p) => p.hex), ["#112233", "#AABBCC"]);
  });

  it("refuses a bible without colours", () => {
    assert.throws(() => parseStyle("# Style bible: X\n"), /palette/);
  });

  it("puts the palette, rules and an originality line in every prompt", () => {
    const p = buildPrompt("sprite", "a mushroom knight", parseStyle(BIBLE), true);
    for (const hex of PALETTE) assert.ok(p.includes(hex));
    assert.match(p, /Subject: a mushroom knight/);
    assert.match(p, /Transparent background/);
    assert.match(p, /No gradients/);
    assert.match(p, /no existing characters/);
  });

  it("hashes, seeds and slugs stably", () => {
    assert.equal(styleHash(parseStyle(BIBLE)), styleHash(parseStyle(BIBLE)));
    assert.equal(seedFrom("a"), seedFrom("a"));
    assert.ok(seedFrom("a") >= 0 && seedFrom("a") < 2 ** 31);
    assert.equal(slugify("  A Mushroom Knight!! (big) "), "a-mushroom-knight-big");
    assert.equal(slugify("!!!"), "asset");
  });
});
