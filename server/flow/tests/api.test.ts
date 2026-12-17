// JSON API the T-08 web UI calls: start, next question, answer.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import { createFlowServer } from "../src/server.ts";
import { buildSystemPrompt } from "../src/model.ts";

describe("JSON API", () => {
  const gamesRoot = mkdtempSync(join(tmpdir(), "bp-flow-games-"));
  const server = createFlowServer({ gamesRoot });
  let base = "";
  before(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  const post = async (path: string, body: unknown) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };

  it("runs a whole flow and writes the files", async () => {
    const start = await post("/api/flow", { game: "games/api-test" });
    assert.equal(start.status, 201);
    const id = start.body.id;
    assert.equal(start.body.question.step, "pitch");
    let res = start;
    const answers = ["A puzzle game about sliding ice blocks onto switches"];
    while (!res.body.done) {
      res = await post(`/api/flow/${id}/answer`, { answer: answers.shift() ?? "" });
      assert.equal(res.status, 200);
    }
    assert.deepEqual(res.body.files.sort(), ["games/api-test/.buildparty/GameSoul.md", "games/api-test/.buildparty/plan.json", "games/api-test/.buildparty/style-bible.md"]);
    assert.ok(existsSync(join(gamesRoot, "api-test/.buildparty/GameSoul.md")));
    assert.match(readFileSync(join(gamesRoot, "api-test/.buildparty/GameSoul.md"), "utf8"), /ice blocks/);
    const get = await (await fetch(`${base}/api/flow/${id}`)).json() as any;
    assert.equal(get.done, true);
    assert.equal(get.question, null);
  });

  it("rejects game paths outside games/<name>", async () => {
    for (const game of ["../etc", "games/../x", "games/A B", "/tmp/x", "games/a/b"]) {
      const r = await post("/api/flow", { game });
      assert.equal(r.status, 400, game);
    }
  });

  it("refuses non-JSON posts (no cross-site form posts)", async () => {
    const r = await fetch(base + "/api/flow", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ game: "games/x" }) });
    assert.equal(r.status, 415);
  });

  it("404s an unknown flow", async () => {
    const r = await post("/api/flow/nope/answer", { answer: "x" });
    assert.equal(r.status, 404);
  });

  it("serves the text-only page", async () => {
    const r = await fetch(base + "/");
    assert.equal(r.status, 200);
    assert.match(await r.text(), /BuildParty/);
  });
});

describe("prompts", () => {
  it("question and brief prompts are built on the vendored skills, with attribution", () => {
    for (const role of ["question", "brief"] as const) {
      const p = buildSystemPrompt(role);
      assert.match(p, /Borrowed\.\*\* Adapted for BuildParty from `library\/skills\/brainstorm-game\/SKILL\.md`/);
      assert.match(p, /summerengine\/summer/);
      assert.match(p, /license MIT/);
    }
    assert.match(buildSystemPrompt("question"), /brainstorming\/SKILL\.md/);
  });
});
