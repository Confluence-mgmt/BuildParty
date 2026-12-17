import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BIBLE, tempGame } from "./helpers.ts";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "../bin/assets.mjs");
const env = { ...process.env, OPENAI_API_KEY: "", FAL_KEY: "", BP_ASSET_PROVIDER: "" };

describe("assets CLI", () => {
  it("generates from the game's style bible and lists the manifest", () => {
    const game = tempGame();
    mkdirSync(join(game, ".buildparty"), { recursive: true });
    writeFileSync(join(game, ".buildparty/style-bible.md"), BIBLE);
    const g = spawnSync(process.execPath, [BIN, "generate", "--game", game, "--kind", "icon", "--prompt", "a glowing gem", "--size", "32x32"], { encoding: "utf8", env });
    assert.equal(g.status, 0, g.stderr);
    const rec = JSON.parse(g.stdout);
    assert.equal(rec.provider, "placeholder");
    assert.equal(rec.file, "assets/generated/icon/a-glowing-gem.png");
    assert.deepEqual([rec.width, rec.height], [32, 32]);
    const l = spawnSync(process.execPath, [BIN, "list", "--game", game], { encoding: "utf8", env });
    assert.equal(JSON.parse(l.stdout).assets.length, 1);
  });

  it("refuses to draw without a style bible", () => {
    const g = spawnSync(process.execPath, [BIN, "generate", "--game", tempGame(), "--kind", "icon", "--prompt", "gem"], { encoding: "utf8", env });
    assert.equal(g.status, 1);
    assert.match(g.stderr, /style-bible.md is missing/);
  });
});
