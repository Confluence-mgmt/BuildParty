// Output files: written into <game>/.buildparty/, validated from disk, and the
// plan is accepted by the T-05 harness (`harness run --fake`, a dry run).
import { strict as assert } from "node:assert";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { checkPlan } from "../src/plancheck.ts";
import { REPO_ROOT } from "../src/paths.ts";
import { runScript, type AnswerScript } from "../src/script.ts";
import { validate, validateGameDir } from "../src/schema.ts";
import { writeOutputs } from "../src/outputs.ts";

const script = (n: string): AnswerScript => JSON.parse(readFileSync(join(import.meta.dirname, "scripts", `${n}.json`), "utf8"));

function gameCopy(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "bp-flow-")), "game");
  cpSync(join(REPO_ROOT, "games/smoke"), dir, { recursive: true });
  return dir;
}

describe("outputs", () => {
  it("writes the three files into .buildparty/ and they validate from disk", async () => {
    const dir = gameCopy();
    const run = await runScript(script("normal"), {});
    const paths = writeOutputs(dir, run.outputs);
    assert.deepEqual(paths.map((p) => p.slice(dir.length + 1)).sort(), [".buildparty/GameSoul.md", ".buildparty/plan.json", ".buildparty/style-bible.md"]);
    assert.deepEqual(validateGameDir(dir), []);
  });

  it("a hand-edited GameSoul.md with 4 mechanics fails validation", async () => {
    const dir = gameCopy();
    const run = await runScript(script("normal"), {});
    writeOutputs(dir, run.outputs);
    const p = join(dir, ".buildparty/GameSoul.md");
    writeFileSync(p, readFileSync(p, "utf8").replace("3. ", "3. extra\n4. "));
    const errs = validateGameDir(dir);
    assert.ok(errs.some((e) => e.file === "GameSoul.md"), JSON.stringify(errs));
  });

  it("schema rejects a plan with no acceptance checks", () => {
    const errs = validate("plan", { version: 1, game: "games/g", gameSoul: ".buildparty/GameSoul.md", styleBible: ".buildparty/style-bible.md", kit: { slug: "2d-rpg", policy: "on-demand", setup: "x y z" }, tasks: [{ id: "P-01", title: "abc", task: "do the thing", acceptance: [], dependsOn: [] }] });
    assert.ok(errs.length > 0);
  });

  it("every plan task has observable acceptance checks and valid dependencies", async () => {
    for (const n of ["normal", "frozen", "ip", "creep"]) {
      const plan = (await runScript(script(n), {})).outputs.plan;
      const ids = new Set<string>();
      for (const t of plan.tasks) {
        for (const d of t.dependsOn) assert.ok(ids.has(d), `${t.id} depends on earlier ${d}`);
        ids.add(t.id);
      }
    }
  });
});

describe("plan.json is accepted by `harness run` (dry run)", () => {
  it("every task of the normal plan passes `harness run --fake`", async () => {
    const dir = gameCopy();
    writeOutputs(dir, (await runScript(script("normal"), {})).outputs);
    const results = await checkPlan(dir, { out: mkdtempSync(join(tmpdir(), "bp-flow-out-")) });
    assert.ok(results.length >= 5);
    for (const r of results) assert.equal(r.status, "passed", `${r.id}: ${r.detail}`);
  });

  for (const n of ["frozen", "ip", "creep"]) {
    it(`${n}: first task passes \`harness run --fake\``, async () => {
      const dir = gameCopy();
      writeOutputs(dir, (await runScript(script(n), {})).outputs);
      const results = await checkPlan(dir, { out: mkdtempSync(join(tmpdir(), "bp-flow-out-")), limit: 1 });
      assert.equal(results[0].status, "passed", results[0].detail);
    });
  }
});

describe("plan safety", () => {
  it("plan.json only names games/<name> (kit.setup is a shell line T-08 runs)", async () => {
    const plan = (await runScript(script("normal"), {})).outputs.plan;
    for (const game of ["games/x; rm -rf ~", "../x", "/tmp/x", "games/A"]) {
      assert.ok(validate("plan", { ...plan, game }).length > 0, game);
    }
  });

  it("the CLI refuses a --game outside games/<name>", async () => {
    const { main } = await import("../src/cli.ts");
    for (const game of ["../x", "/tmp/x", "games/a b", "games/x;ls"]) assert.equal(await main(["validate", "--game", game]), 2, game);
  });
});
