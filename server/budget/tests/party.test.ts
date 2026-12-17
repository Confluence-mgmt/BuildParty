/**
 * T-32b through the real party server (server/app, fake models, $0): the
 * budget routes are host-only, the meter reads the party's budget, raising it
 * is stored in the party database, and a friend who joins mid-session gets a
 * catch-up from their buddy.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partyAgents } from "../../app/src/agents.ts";
import { createPartyServer, type PartyServer } from "../../app/src/server.ts";
import { Friend, postJson, testConfig, until } from "../../app/tests/helpers.ts";
import { budgets } from "../src/registry.ts";

let app: PartyServer;
let base = "";
let ws = "";

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-budget-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, publicUrl: base, log: () => undefined }),
    chatRate: { perSecond: 100, burst: 100 },
    rate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
});
after(async () => {
  await app.close();
  budgets.reset();
});

const get = async (path: string, token?: string) => {
  const r = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
};

test("Cost runaway: the budget meter is host only and the host can raise the budget", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5 });
  const auth = { authorization: `Bearer ${p.hostToken}` };
  assert.equal((await get(`/parties/${p.partyId}/budget`)).status, 403, "no token");
  assert.equal((await get(`/parties/${p.partyId}/budget`, p.inviteToken)).status, 403, "a friend's invite is not the host");
  assert.equal((await get(`/parties/p_nope/budget`, p.hostToken)).status, 404);

  const m = await get(`/parties/${p.partyId}/budget`, p.hostToken);
  assert.equal(m.status, 200);
  assert.equal(m.json.budgetUsd, 5);
  assert.equal(m.json.spentUsd, 0);
  assert.equal(m.json.level, "ok");
  assert.equal(m.json.warnAt, 0.8);

  assert.equal((await postJson(base, `/parties/${p.partyId}/budget`, { budgetUsd: -2 }, auth)).status, 400);
  assert.equal((await postJson(base, `/parties/${p.partyId}/budget`, { budgetUsd: 9 })).status, 403);
  const raised = await postJson(base, `/parties/${p.partyId}/budget`, { budgetUsd: 9 }, auth);
  assert.equal(raised.status, 200);
  assert.equal(raised.json.budgetUsd, 9);
  assert.equal((await get(`/parties/${p.partyId}/budget`, p.hostToken)).json.budgetUsd, 9);

  // Spend recorded for this party shows up per agent; 100% holds new jobs.
  budgets.party(p.partyId).record({ usd: 9, agent: "studio", laneId: "l1", taskId: "t1" });
  const full = await get(`/parties/${p.partyId}/budget`, p.hostToken);
  assert.equal(full.json.level, "full");
  assert.equal(full.json.perAgent.find((a: { agent: string }) => a.agent === "studio")?.usd, 9);
  let started = false;
  const job = budgets.party(p.partyId).admit({ what: "a task" }).then(() => (started = true));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(started, false, "a new job waits at 100%");
  assert.equal((await get(`/parties/${p.partyId}/budget`, p.hostToken)).json.waiting.length, 1);
  await postJson(base, `/parties/${p.partyId}/budget`, { budgetUsd: 15 }, auth);
  await job;
  assert.equal(started, true, "raising the budget starts the waiting job");

  assert.equal((await postJson(base, `/parties/${p.partyId}/budget/asks/nope`, { yes: true }, auth)).status, 404);
  assert.equal((await postJson(base, `/parties/${p.partyId}/budget/asks/nope`, { maybe: 1 }, auth)).status, 400);
});

test("Friend joins mid-session: the late friend's buddy gives a catch-up from the Board", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5, mode: "everyone" });
  const ana = await (await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken })).ready();
  const ben = await (await Friend.join(ws, p.partyId, { name: "Ben", inviteToken: p.inviteToken })).ready();
  try {
    ana.send({ type: "start-phase", phase: "ideate" });
    await until(() => ana.board?.party.phase === "ideate", "ideate");
    const cy = await (await Friend.join(ws, p.partyId, { name: "Cy", inviteToken: p.inviteToken })).ready();
    try {
      const line = await until(() => cy.buddy.find((b) => b.memberId === cy.welcome!.memberId && /picking an idea/i.test(b.text)), "Cy's catch-up", 10_000);
      assert.match(line.text, /Ana/, "names who is here");
      assert.ok(line.text.split(/\s+/).length <= 120, "short enough to read in 30 seconds");
    } finally {
      await cy.room.leave();
    }
  } finally {
    await ben.room.leave();
    await ana.room.leave();
  }
});
