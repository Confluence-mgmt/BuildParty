/**
 * T-32a (j): game ids are claimed atomically. Two parties naming the same game
 * at the same moment must never share a folder, whatever their display names.
 * Ten separate processes create a game with the same name at once.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { git } from "../src/git.ts";
import { AlreadyExistsError, GameStore } from "../src/store.ts";
import { newStore, tinyKit, tmp } from "./helpers.ts";

const STORE = fileURLToPath(new URL("../src/store.ts", import.meta.url));

/** Starts n processes that wait for a go file, then all call `call` on one store; resolves their JSON outputs. */
async function together(n: number, root: string, kit: string, call: "createUnique" | "create"): Promise<{ ok?: string; err?: string }[]> {
  const dir = tmp("bp-race-");
  const go = join(dir, "go");
  const script = `
    import { existsSync } from "node:fs";
    import { GameStore } from ${JSON.stringify(STORE)};
    const store = new GameStore({ root: ${JSON.stringify(root)} });
    while (!existsSync(${JSON.stringify(go)})) await new Promise((r) => setTimeout(r, 2));
    try {
      const m = store.${call}("glow-garden", { fromKit: ${JSON.stringify(kit)} }, { credits: [process.argv[1]] });
      console.log(JSON.stringify({ ok: m.id }));
    } catch (e) {
      console.log(JSON.stringify({ err: e.constructor.name + ": " + e.message }));
    }
  `;
  const runs = Array.from({ length: n }, (_, i) =>
    new Promise<{ ok?: string; err?: string }>((resolve, reject) => {
      const p = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, `party-${i}`], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let errText = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (errText += d));
      p.on("close", (code) => {
        const line = out.trim().split("\n").pop() ?? "";
        try {
          resolve(JSON.parse(line) as { ok?: string; err?: string });
        } catch {
          reject(new Error(`process ${i} exited ${code}: ${out}${errText}`));
        }
      });
    }),
  );
  // Give every process time to load, then release them all at once.
  await new Promise((r) => setTimeout(r, 2500));
  writeFileSync(go, "");
  return Promise.all(runs);
}

test("T-32a: 10 concurrent creates with the same name produce 10 distinct game folders with separate histories", { timeout: 120_000 }, async () => {
  const { store, root } = newStore();
  const kit = tinyKit();
  const results = await together(10, root, kit, "createUnique");
  const ids = results.map((r) => {
    assert.ok(r.ok, `every create succeeded: ${r.err}`);
    return r.ok!;
  });
  assert.equal(new Set(ids).size, 10, `10 distinct ids: ${ids.join(", ")}`);
  assert.ok(ids.includes("glow-garden"));
  for (const id of ids) {
    assert.ok(store.exists(id), `${id} is a game`);
    assert.ok(store.isWorkspace(id), `${id} has its own workspace`);
    const ws = store.workspaceDir(id);
    // Its own history: one commit, made from the kit, and a credit for exactly one party.
    const log = git(["log", "--format=%s", "main"], { gitDir: store.repoDir(id) }).trim().split("\n");
    assert.equal(log.length, 1, `${id} has one commit: ${log.join(" | ")}`);
    const commonDir = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ws }).trim();
    assert.equal(commonDir, store.repoDir(id), `${id}'s workspace belongs to ${id}.git`);
    assert.equal(store.meta(id).credits.length, 1, `${id} is credited to one party`);
    assert.ok(readdirSync(ws).includes("project.godot"));
  }
  // One party per game: every credit is different.
  assert.equal(new Set(ids.map((id) => store.meta(id).credits[0])).size, 10);
});

test("T-32a: the same id created by 10 processes at once: exactly one wins, the others get AlreadyExistsError", { timeout: 120_000 }, async () => {
  const { store, root } = newStore();
  const kit = tinyKit();
  const results = await together(10, root, kit, "create");
  const won = results.filter((r) => r.ok);
  assert.equal(won.length, 1, JSON.stringify(results));
  for (const r of results.filter((x) => x.err)) assert.match(r.err!, /^AlreadyExistsError/);
  assert.equal(git(["log", "--format=%s", "main"], { gitDir: store.repoDir("glow-garden") }).trim().split("\n").length, 1);
});

test("T-32a: create refuses a taken id and leaves nothing behind when it fails", () => {
  const { store } = newStore();
  const kit = tinyKit();
  store.create("a-game", { fromKit: kit });
  assert.throws(() => store.create("a-game", { fromKit: kit }), AlreadyExistsError);
  assert.throws(() => store.create("b-game", { fromTag: { gameId: "a-game", version: "v9" } }));
  assert.equal(store.exists("b-game"), false);
  assert.deepEqual(readdirSync(store.root).filter((n) => n.startsWith("b-game")), [], "no half-made b-game folders");
  // The freed id works afterwards.
  store.tag("a-game", "v1");
  assert.equal(store.create("b-game", { fromTag: { gameId: "a-game", version: "v1" } }).id, "b-game");
  assert.ok(store.isWorkspace("b-game"));
  assert.equal(new GameStore({ root: store.root }).createUnique("A Game!", { fromKit: kit }).id, "a-game-2");
});
