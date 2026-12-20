// T-96 strict run 5: three friends pitched a platformer (two said "platformer"), the merged card the live
// models wrote read "a candy factory puzzle with crates, plates and keys", and the game got the puzzle kit
// (no hot reload, solo): the build stopped. The friends' own cards decide the genre when most of them agree.
import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { flowStateFor } from "../src/soul.ts";

const card = (id: string, title: string, oneLine: string) => ({ id, kind: "pitch", title, oneLine, authorId: id, votes: [] }) as never;

describe("genre: the friends' own pitches outvote the merged card", () => {
  const gamesRoot = mkdtempSync(join(tmpdir(), "bp-genre-"));
  it("two of three friends' cards name a platformer: the platformer kit, not the merged card's puzzle", () => {
    const st = flowStateFor({
      winner: card("w", "Candy Factory Escape", "A candy factory puzzle with crates, plates, keys and a slow robot"),
      addOns: [
        card("a", "Candy belts", "A platformer through a candy factory with conveyor belts"),
        card("b", "Sweet dodge", "Collect sweets and dodge the factory robots"),
        card("c", "Factory run", "A side-scrolling platformer to the end of the factory"),
      ],
      gamesRoot,
    }, "candy");
    assert.equal(st.answers.genre, "platformer");
  });

  it("without a majority among the friends, the merged card still decides", () => {
    const st = flowStateFor({
      winner: card("w", "Crate Lab", "A puzzle where we push crates onto plates"),
      addOns: [card("a", "Jumpy", "A platformer with jumps"), card("b", "Swarm", "Survive the swarm in an arena")],
      gamesRoot,
    }, "crate");
    assert.equal(st.answers.genre, "puzzle");
  });

  it("T-96 clean run 1: the winner is one friend's card with no genre words; all the friends' pitches still decide", () => {
    // Three platformer pitches; the group voted the lily-pad card, which the live buddy titled "Pond Dash at Dusk",
    // and the merged-card-only check had no friends' cards to count: the racing kit, no hot reload, build stopped.
    const st = flowStateFor({
      winner: card("b", "Pond Dash at Dusk", "A sunset pond racer: dash around the lily pads and race the swamp bugs to the far bank"),
      addOns: [],
      friends: [
        card("a", "Foggy Swamp Bounce", "A platformer where we bounce through a foggy swamp at night"),
        card("b", "Pond Dash at Dusk", "Dash between lily pads around the sunset pond and dodge swamp bugs together"),
        card("c", "Bug Stomp Bayou", "A swamp platformer where we stomp bugs and grab coins"),
      ],
      gamesRoot,
    }, "pond");
    assert.equal(st.answers.genre, "platformer");
  });

  it("a friend with two platformer cards still counts once: no majority, the winner decides", () => {
    const st = flowStateFor({
      winner: card("w", "Crate Lab", "A puzzle where we push crates onto plates"),
      addOns: [],
      friends: [
        ({ id: "a1", kind: "pitch", title: "Jumpy", oneLine: "A platformer with jumps", authorId: "a", votes: [] }) as never,
        ({ id: "a2", kind: "pitch", title: "Jumpier", oneLine: "A platformer with double jumps", authorId: "a", votes: [] }) as never,
        card("b", "Crates", "Push crates onto plates"),
      ],
      gamesRoot,
    }, "crate2");
    assert.equal(st.answers.genre, "puzzle");
  });
});
