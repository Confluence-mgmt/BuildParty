/**
 * T-24: the "Continue a world" routes (server/worlds) mounted on the party
 * server through `routes`, with the party's own host and member tokens.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSave, WorldStore, worldsRouter } from "../../worlds/src/index.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { testConfig } from "./helpers.ts";

let app: PartyServer;
let worlds: WorldStore;
let dir: string;
let base: string;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "bp-app-worlds-"));
  worlds = new WorldStore({ dataDir: dir });
  const config = await testConfig();
  app = createPartyServer(config, {
    routes: (express, store) =>
      express.use(
        worldsRouter({
          store: worlds,
          auth: { isHost: (p, t) => store.isHostToken(p, t), isMember: (p, t) => store.memberForToken(p, t) !== undefined },
        }),
      ),
  });
  const port = await app.listen();
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await app.close();
  worlds.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a party's host lists its worlds; strangers and other parties' hosts can't", async () => {
  const mk = async () => (await (await fetch(`${base}/parties`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()) as { partyId: string; hostToken: string };
  const a = await mk();
  const b = await mk();
  const w = worlds.world(a.partyId, "mp-smoke");
  worlds.addSave(w.id, makeSave({ counter: 4 }, { gameVersion: "v1" }));
  const list = (who: string, party = a.partyId) => fetch(`${base}/parties/${party}/worlds`, { headers: { authorization: `Bearer ${who}` } });
  const ok = await list(a.hostToken);
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { worlds: { gameSlug: string; latest: { gameVersion: string } }[] };
  assert.equal(body.worlds[0]?.gameSlug, "mp-smoke");
  assert.equal(body.worlds[0]?.latest.gameVersion, "v1");
  assert.equal((await list(b.hostToken)).status, 403);
  assert.equal((await list("nonsense")).status, 403);
  const empty = (await (await list(b.hostToken, b.partyId)).json()) as { worlds: unknown[] };
  assert.deepEqual(empty.worlds, []);
  // The party routes still work next to the worlds routes.
  assert.equal((await fetch(`${base}/health`)).status, 200);
});
