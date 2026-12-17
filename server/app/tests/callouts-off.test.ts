/** T-21: without the agents (the stub buddy) the call-out route says call-outs are off. Own file: one Colyseus server per process. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPartyServer } from "../src/server.ts";
import { postJson, testConfig } from "./helpers.ts";

test("without the agents the route answers 503", async () => {
  const config = await testConfig();
  const base = `http://127.0.0.1:${config.port}`;
  const app = createPartyServer(config, { games: null });
  await app.listen();
  try {
    const { partyId, hostToken } = (await postJson(base, "/parties", { hostName: "Mo" })).json;
    const r = await postJson(base, `/parties/${partyId}/callouts`, { text: "x" }, { authorization: `Bearer ${hostToken}` });
    assert.equal(r.status, 503);
  } finally {
    await app.close();
  }
});
