// Live: real Claude models (Sonnet phrases questions, Opus writes the brief).
// Skips without ANTHROPIC_API_KEY. Run with `make flow-live`.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ClaudeModel } from "../../src/model.ts";
import { parseGameSoul, parseStyleBible } from "../../src/outputs.ts";
import { runScript } from "../../src/script.ts";
import { validate } from "../../src/schema.ts";
import { findIp } from "../../src/guard.ts";

const skip = process.env.ANTHROPIC_API_KEY ? false : "ANTHROPIC_API_KEY not set";

describe("live flow", { skip }, () => {
  for (const name of ["normal", "ip"]) {
    it(`${name}: the Opus-written brief validates against the schemas`, { timeout: 600_000 }, async () => {
      const script = JSON.parse(readFileSync(join(import.meta.dirname, "..", "scripts", `${name}.json`), "utf8"));
      const model = new ClaudeModel();
      const run = await runScript(script, { model });
      const soul = parseGameSoul(run.files["GameSoul.md"]);
      assert.deepEqual(validate("gamesoul", soul), []);
      assert.deepEqual(validate("style-bible", parseStyleBible(run.files["style-bible.md"])), []);
      assert.deepEqual(validate("plan", JSON.parse(run.files["plan.json"])), []);
      assert.equal(findIp(run.files["GameSoul.md"].replace(/## Later[\s\S]*/, "")), null);
      assert.ok(model.calls.brief >= 1, "Opus wrote the brief");
      process.stdout.write(run.files["GameSoul.md"] + "\n");
    });
  }
});
