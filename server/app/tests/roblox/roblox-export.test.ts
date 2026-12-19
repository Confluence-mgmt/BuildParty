/**
 * T-38: export of a Roblox game returns the Rojo project zip plus the .rbxl
 * of that version; a Godot game's zip is unchanged (no .rbxl). Needs the
 * Roblox tools (BP_ROBLOX_BIN): `make roblox-test`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import express from "express";
import { newStore } from "../../../gamestore/tests/helpers.ts";
import { REPO_ROOT } from "../../src/agents.ts";
import { mountExport } from "../../src/export.ts";
import type { Store } from "../../src/db.ts";

function names(zip: Buffer, dir: string): string[] {
  writeFileSync(join(dir, "x.zip"), zip);
  return spawnSync("unzip", ["-Z1", join(dir, "x.zip")], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
}

// Like the T-35/T-37 Roblox suites: CI runners have no user namespaces, so the checks run unisolated here.
const allowUnisolated = true;

test("a Roblox game's export holds the Rojo project and the .rbxl; a Godot game's does not", { timeout: 120_000 }, async () => {
  mkdirSync(join(REPO_ROOT, "build"), { recursive: true });
  const work = mkdtempSync(join(REPO_ROOT, "build", "t38-export-"));
  const { store } = newStore();
  // A party's Roblox game: the obby kit plus its plan, adopted like the party server does.
  const ws = store.workspaceDir("sky-hop");
  cpSync(join(REPO_ROOT, "games/_roblox/obby"), ws, { recursive: true });
  const plan = { version: 1, engine: "roblox", game: "games/sky-hop", kit: { slug: "obby", policy: "vendored", setup: "cp -r games/_roblox/obby/. games/sky-hop/" }, tasks: [] };
  mkdirSync(join(ws, ".buildparty"), { recursive: true });
  writeFileSync(join(ws, ".buildparty/plan.json"), JSON.stringify(plan));
  store.adopt("sky-hop", ws, { message: "Roblox obby" });
  store.create("glow-caves", { fromKit: join(REPO_ROOT, "games/smoke"), kitName: "smoke" }, { credits: ["Ben"] });

  const app = express();
  mountExport(app, { store: {} as Store, games: store, ensureRoom: async () => undefined, allow: () => true, robloxWorkRoot: join(work, "rbxl"), robloxOptions: { allowUnisolated } });
  const server = app.listen(0);
  try {
    const port = (server.address() as { port: number }).port;
    const r = await fetch(`http://127.0.0.1:${port}/games/sky-hop/export`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-roblox-place"), "included");
    const files = names(Buffer.from(await r.arrayBuffer()), work);
    assert.ok(files.includes("sky-hop/sky-hop.rbxl"), files.join(" "));
    assert.ok(files.includes("sky-hop/default.project.json"), "the Rojo project");
    assert.ok(files.includes("sky-hop/src/shared/Course.luau"));
    const g = await fetch(`http://127.0.0.1:${port}/games/glow-caves/export`);
    assert.equal(g.status, 200);
    assert.equal(g.headers.get("x-roblox-place"), null);
    assert.ok(!names(Buffer.from(await g.arrayBuffer()), work).some((f) => f.endsWith(".rbxl")));
  } finally {
    server.close();
    rmSync(work, { recursive: true, force: true });
  }
});
