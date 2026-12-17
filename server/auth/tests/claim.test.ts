/** Guest claim ("Save my stuff") and My games. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Browser, startApp, type TestApp } from "./helpers.ts";

let t: TestApp;
before(async () => {
  t = await startApp();
  // Gil hosted p_one, joined p_two and p_three as a guest.
  t.parties.add("p_one", 3000, [["m_gil", "Gil"], ["m_x", "Xia"]], "glow-garden");
  t.parties.add("p_two", 5000, [["m_hana", "Hana"], ["m_gil2", "Gil"]]);
  t.parties.add("p_three", 1000, [["m_ivo", "Ivo"], ["m_gil3", "Gilly"]]);
});
after(async () => t.close());

test("Save my stuff: one tap makes the account and links every party seat", async () => {
  const gil = new Browser(t.base);
  const seats = [
    { partyId: "p_one", hostToken: t.parties.hostToken("p_one") },
    { partyId: "p_two", memberToken: t.parties.memberToken("p_two", "m_gil2") },
    { partyId: "p_three", memberToken: t.parties.memberToken("p_three", "m_gil3") },
  ];
  const r = await gil.register("Gil", seats);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.deepEqual(
    r.json.claimed.linked.map((l: { partyId: string; role: string }) => `${l.partyId}:${l.role}`),
    ["p_one:host", "p_two:member", "p_three:member"],
  );
  const games = await gil.req("GET", "/auth/me/games");
  assert.equal(games.status, 200);
  // Last played first.
  assert.deepEqual(
    games.json.games.map((g: { partyId: string }) => g.partyId),
    ["p_two", "p_one", "p_three"],
  );
  const one = games.json.games.find((g: { partyId: string }) => g.partyId === "p_one");
  assert.equal(one.role, "host");
  assert.equal(one.title, "glow-garden");
  assert.equal(one.lastPlayedAt, 3000);
  assert.equal(games.json.games.find((g: { partyId: string }) => g.partyId === "p_three").memberName, "Gilly");
});

test("a host who rejoined with a member token is still linked as host", async () => {
  t.parties.add("p_hostmember", 10, [["m_h", "Host"], ["m_f", "Friend"]]);
  const b = new Browser(t.base);
  const r = await b.register("Host", [{ partyId: "p_hostmember", memberToken: t.parties.memberToken("p_hostmember", "m_h") }]);
  assert.equal(r.json.claimed.linked[0].role, "host");
});

test("Continue on another device: sign in, open My games, get a fresh member token", async () => {
  const laptop = new Browser(t.base);
  t.parties.add("p_cont", 50, [["m_host", "H"], ["m_me", "Me"]]);
  await laptop.register("Me", [{ partyId: "p_cont", memberToken: t.parties.memberToken("p_cont", "m_me") }]);
  const phone = new Browser(t.base);
  phone.key = laptop.key;
  await phone.login();
  const c = await phone.req("POST", "/auth/me/games/p_cont/continue", {});
  assert.equal(c.status, 200);
  assert.equal(c.json.memberId, "m_me");
  assert.equal(c.json.memberToken, t.parties.issued.at(-1)!.token);
  // Not my game: no token.
  assert.equal((await phone.req("POST", "/auth/me/games/p_one/continue", {})).status, 404);
});

test("My games needs a session and skips parties that are gone", async () => {
  const anon = new Browser(t.base);
  assert.equal((await anon.req("GET", "/auth/me/games")).status, 401);
  t.parties.add("p_gone", 1, [["m_a", "A"]]);
  const b = new Browser(t.base);
  await b.register("A", [{ partyId: "p_gone", hostToken: t.parties.hostToken("p_gone") }]);
  t.parties.parties.delete("p_gone");
  assert.deepEqual((await b.req("GET", "/auth/me/games")).json.games, []);
});

test("claim needs an account", async () => {
  const anon = new Browser(t.base);
  const r = await anon.req("POST", "/auth/claim", { seats: [{ partyId: "p_one", hostToken: t.parties.hostToken("p_one") }] });
  assert.equal(r.status, 401);
});
