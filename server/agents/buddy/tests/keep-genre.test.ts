// T-96 strict run 8: friends pitched "a space station arena" and "survive the blob swarm"; the live buddy's
// card read "a leaky space station hop-and-stomp game", and the game got the platformer kit. The genre a
// friend's own words name stays on their card.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { keepGenre } from "../src/buddy.ts";

describe("pitch cards keep the friend's genre", () => {
  it("a card whose words lost the genre gets it back in plain words", () => {
    const c = keepGenre({ title: "Leaky Station", oneLine: "A leaky space station hop-and-stomp game" }, "A space station arena where we fight off alien slime");
    assert.match(c.oneLine, /Arena survivor/);
  });
  it("a card that still says it is left alone", () => {
    const card = { title: "Bee Rush", oneLine: "Survive a swarm of angry bees in a meadow arena" };
    assert.deepEqual(keepGenre(card, "An arena where we hold off a swarm of bees"), card);
  });
  it("no genre in the friend's words: nothing is added", () => {
    const card = { title: "Slime", oneLine: "Slime keeps leaking in and we hold the line" };
    assert.deepEqual(keepGenre(card, "Slime keeps leaking in and we hold the line"), card);
  });
});
