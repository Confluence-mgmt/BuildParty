// T-30: a remix opens from the original's GameSoul. The Director posts the
// original as the base pitch, asks what to change, and writes the new
// GameSoul into the remix's own folder, in all three group modes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { linkValues } from "@buildparty/board";
import { findIp } from "../../../flow/src/guard.ts";
import { KITS, kitFor } from "../../../flow/src/kits.ts";
import type { RemixBase } from "../src/director.ts";
import { TestParty } from "./helpers.ts";

const BASE: RemixBase = {
  gameId: "crate-quest-remix",
  title: "Crate Quest",
  pitch: "A puzzle game where you push crates onto plates to open the doors before the timer runs out",
  genre: "Puzzle (push, plan, solve)",
  mechanics: ["Push crates", "Pressure plates open doors", "A timer per room"],
};

const PUZZLE_KIT = kitFor("puzzle", { party: true }).slug;

function remixParty(mode: "everyone" | "leader" | "inspire" = "everyone", leaderId?: string): TestParty {
  const p = new TestParty(undefined, { mode, leaderId, director: { remix: () => BASE } });
  // The remix game's workspace already exists (GameStore.create from the original's tag).
  mkdirSync(join(p.gamesRoot, BASE.gameId), { recursive: true });
  return p;
}

function done(p: TestParty) {
  const g = p.gameSoul();
  assert.match(g.md, /\*\*Genre:\*\* Puzzle/, "the original's genre, whatever the changes say");
  assert.equal(g.soul.kit.slug, PUZZLE_KIT, "the original's kit (its code is already in the folder)");
  assert.deepEqual(g.errors, [], `GameSoul.md is schema-valid:\n${g.md}`);
  assert.equal(p.state.party.phase, "realize");
  assert.equal(p.director.stage, "done");
  assert.equal(p.director.result!.slug, BASE.gameId, "written into the remix's own folder");
  assert.equal(p.director.result!.gameDir, join(p.gamesRoot, BASE.gameId));
  assert.ok(KITS.some((k) => k.slug === g.soul.kit.slug));
  assert.equal(findIp(g.md), null);
  assert.deepEqual(p.refused, [], "the Board accepted every action");
  return g;
}

function baseCard(p: TestParty) {
  const c = p.byDirector("pitch").find((x) => linkValues(x, "game").includes(BASE.gameId));
  assert.ok(c, "the original is on the Board as the base pitch");
  return c!;
}

describe("remix: everyone pitches", () => {
  it("opens with the original, asks what to change, folds in the changes the group keeps", async () => {
    const p = remixParty();
    await p.startIdeate();
    const base = baseCard(p);
    assert.equal(base.title, "Remix: Crate Quest");
    assert.equal(base.oneLine, BASE.pitch);
    assert.match(p.statusText(), /^Here's what this game is: "Crate Quest", A puzzle game where you push crates.*What do you want to change\?/);
    assert.equal(p.director.stage, "review");

    const ice = await p.pitch("m2", "Ice floors", "Icy floors make the crates slide until they hit a wall", "idea");
    const lava = await p.pitch("m3", "Lava", "Lava rooms that melt crates", "idea");
    const racer = await p.pitch("m3", "Racer", "Make it a racing game with cars on a track", "idea");
    for (const m of ["m1", "m2"]) await p.vote(m, racer);
    await p.vote("m1", ice); // host: yes
    await p.vote("m3", ice, -1);
    await p.vote("m1", lava, -1);
    assert.equal(p.director.stage, "review", "Ana has not voted on Bo's change yet");
    await p.vote("m2", lava, -1);
    const g = done(p);
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.equal(win.kind, "merged");
    assert.deepEqual(win.parentIds, [base.id, ice, racer], "base plus the changes that won (ice: Ana, Mike yes, Bo no)");
    assert.match(g.soul.pitch, /push crates onto plates/i, "the original's pitch is the base");
    assert.match(g.soul.pitch, /icy floors/i);
    assert.doesNotMatch(g.md, /lava/i, "the change the group voted down is not in the game");
    assert.match(g.soul.mechanics[0], /Icy floors/, "the change takes the first slot");
    assert.ok(g.soul.mechanics.includes("Push crates"), "the original's mechanics stay after the change");
    assert.match(g.md, /\*\*Genre:\*\* Puzzle/, "the original's genre");
  });

  it("nobody changes anything before the wait runs out: the original as it is", async () => {
    const p = remixParty();
    await p.startIdeate();
    await p.vote("m1", baseCard(p).id);
    assert.equal(p.director.stage, "review");
    await p.timeout();
    const g = done(p);
    assert.equal(p.director.result!.winnerId, baseCard(p).id);
    assert.deepEqual(g.soul.mechanics, BASE.mechanics);
    assert.match(g.soul.pitch, /push crates onto plates/i);
  });

  it("a mode switch or restart reuses the same base card", async () => {
    const p = remixParty();
    await p.startIdeate();
    p.client("m1", { type: "set-mode", mode: "leader", leaderId: "m1" });
    await p.settle();
    assert.equal(p.byDirector("pitch").filter((c) => linkValues(c, "game").includes(BASE.gameId)).length, 1);
    assert.equal(p.director.stage, "review");
  });
});

describe("remix: one leader", () => {
  it("the leader's own changes are in; friends' changes are the leader's call", async () => {
    const p = remixParty("leader", "m2");
    await p.startIdeate();
    const base = baseCard(p);
    assert.match(p.statusText(), /What do you want to change\? Tell your buddy; Ana decides each change\./);
    const own = await p.pitch("m2", "Two players", "Two crate pushers who must cooperate on every plate", "idea");
    const bomb = await p.pitch("m1", "Bombs", "Bomb crates that blow up walls", "idea");
    const keep = await p.pitch("m3", "Bells", "A bell rings when a plate is pressed", "idea");
    assert.equal(p.director.stage, "review");
    await p.vote("m1", bomb); // only the leader decides
    await p.vote("m2", bomb, -1);
    await p.vote("m2", keep);
    const g = done(p);
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.deepEqual(win.parentIds, [base.id, own, keep]);
    assert.doesNotMatch(g.md, /bomb/i);
    assert.match(g.soul.pitch, /push crates onto plates/i);
  });
});

describe("remix: inspire us", () => {
  it("vibe, then three twists on the original, the winning twist folded into the base", async () => {
    const p = remixParty("inspire");
    await p.startIdeate();
    const base = baseCard(p);
    assert.match(p.statusText(), /What do you want to change\? Pick a vibe for your twist/);
    const vibes = p.byDirector("idea").filter((c) => linkValues(c, "vibe").length);
    assert.equal(vibes.length, 4);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, vibes[0].id);
    const twists = p.voteCards();
    assert.equal(twists.length, 3);
    for (const t of twists) assert.match(t.title, /^Crate Quest: /);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, twists[1].id);
    const g = done(p);
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.deepEqual(win.parentIds, [base.id, twists[1].id]);
    assert.match(g.soul.pitch, /push crates onto plates/i);
    assert.ok(g.soul.mechanics.includes("Push crates"));
  });
});

describe("not a remix", () => {
  it("a remix lookup that returns nothing leaves the Director as it was", async () => {
    const p = new TestParty(undefined, { director: { remix: () => undefined } });
    await p.startIdeate();
    assert.equal(p.director.stage, "collect");
    assert.equal(p.director.remixing, undefined);
    assert.ok(!existsSync(join(p.gamesRoot, BASE.gameId)));
  });
});
