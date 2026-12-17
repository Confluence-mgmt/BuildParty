import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { findCreep, findIp, splitList, trimCreep } from "../src/guard.ts";

describe("IP guard", () => {
  it("finds named commercial games and characters", () => {
    for (const t of ["pokemon clone", "Pokémon", "like Minecraft", "a Mario game", "Among Us but cats", "Fortnite", "Zelda-like", "Harry Potter wizard school", "Clash Royale", "flappy bird", "Poke\u0301mon"]) {
      assert.ok(findIp(t), t);
    }
  });
  it("leaves ordinary words alone", () => {
    for (const t of ["impending doom", "a portal gun", "a dark halo of light", "the gods of hades", "sonic boom", "a cozy farm", "tetrahedron puzzle"]) {
      assert.equal(findIp(t), null, t);
    }
  });
  it("offers an original take without the name", () => {
    const hit = findIp("pokemon but darker")!;
    assert.ok(!/pok/i.test(hit.take));
    assert.ok(hit.take.length > 10);
  });
});

describe("scope guard", () => {
  it("spots scope creep", () => {
    assert.ok(findCreep("an MMO with crafting").length >= 2);
    assert.ok(findCreep("100 levels").length === 1);
    assert.deepEqual(findCreep("jump on frogs"), []);
  });
  it("trims a pitch down to what fits", () => {
    const t = trimCreep("An open world MMO platformer with 100 levels, online co-op, crafting and a skill tree");
    assert.equal(t.kept, "A platformer");
    assert.ok(t.cut.length >= 4);
  });
  it("catches creep that straddles a separator", () => {
    const t = trimCreep("A platformer to play with friends");
    assert.ok(!/friends/i.test(t.kept), t.kept);
    assert.ok(t.cut.some((c) => c.startsWith("Multiplayer")), String(t.cut));
    assert.deepEqual(findCreep(t.kept), []);
  });
  it("splits lists", () => {
    assert.deepEqual(splitList("a; b\nc, d"), ["a", "b", "c", "d"]);
    assert.deepEqual(splitList("1. jump\n2. dash"), ["jump", "dash"]);
  });
});

describe("party scope (T-15): co-op and multiplayer are expected inside a party", () => {
  it("a solo check parks co-op and multiplayer; a party check does not", () => {
    for (const t of ["online co-op cave diving", "a multiplayer kart race", "play with friends", "4 players on one screen"]) {
      assert.ok(findCreep(t).length, `solo: ${t}`);
      assert.equal(findCreep(t, { party: true }).length, 0, `party: ${t}`);
    }
  });
  it("inside a party, everything else is still creep (MMO, open world, 100 levels)", () => {
    for (const t of ["a massively multiplayer world", "an MMO", "open world", "100 levels"]) {
      assert.ok(findCreep(t, { party: true }).length, t);
    }
  });
  it("trimCreep keeps the co-op clause inside a party and cuts the rest", () => {
    const t = trimCreep("A co-op platformer with 100 levels", { party: true });
    assert.match(t.kept, /co-op platformer/i);
    assert.ok(t.cut.length >= 1);
    assert.doesNotMatch(trimCreep("A co-op platformer with 100 levels").kept, /co-op/i);
  });
});
