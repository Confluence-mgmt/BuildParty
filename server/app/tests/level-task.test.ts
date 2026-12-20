// T-96 (clean runs 5, 7, 9): the starter plan's Core loop task writes no blind contract.
import assert from "node:assert/strict";
import { test } from "node:test";
import { levelTask } from "../src/realtask.ts";

test("the starter plan's Core loop task is a level task; requests and other plan tasks are not", () => {
  assert.equal(levelTask("Core loop: Make the core loop playable: a lava pool blocks the path"), true);
  assert.equal(levelTask("  core loop: make it playable"), true);
  assert.equal(levelTask("Make the kit yours: Read KIT.md"), false);
  assert.equal(levelTask("Change ground color to grass green. A player called out the game"), false);
  assert.equal(levelTask("Add a core loop counter to the HUD"), false);
  assert.equal(levelTask("Core loop polish: smoother camera"), false, "only the starter plan's own title");
});
