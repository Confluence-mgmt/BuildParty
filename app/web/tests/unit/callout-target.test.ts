// T-15f: the world e2e clicks a critter for a call-out. A click outside the
// game's window never reaches the picker (and blurs the canvas), so the
// test may only aim at a critter that is inside the window, with a margin.
import { describe, expect, it } from "vitest";
import { CLICK_MARGIN_PX, critterTarget } from "../world-e2e/probe-check";

const window = [1280, 800] as [number, number];

describe("call-out click target: only a critter the click can reach", () => {
  it("aims at a critter well inside the window", () => {
    const t = critterTarget({ window, critters_at: [[640, 644, "critter_25_8"]] });
    expect(t).toEqual({ at: [640, 644, "critter_25_8"] });
  });

  it("a critter just past the right edge is not a target: walk toward it (the CI flake)", () => {
    // The picker's screen_pos_of counts up to 56 viewport px (112 window px at 2x)
    // past the edge as on screen; the old probe reported this one and Cy clicked at x 1320.
    const t = critterTarget({ window, critters_at: [[1320, 644, "critter_25_8"]] });
    expect(t).toEqual({ walk: 1 });
  });

  it("inside the window but within the margin is not a target either", () => {
    expect(critterTarget({ window, critters_at: [[1280 - CLICK_MARGIN_PX + 1, 644, "c"]] })).toEqual({ walk: 1 });
    expect(critterTarget({ window, critters_at: [[CLICK_MARGIN_PX - 1, 644, "c"]] })).toEqual({ walk: -1 });
    expect(critterTarget({ window, critters_at: [[640, 800 - CLICK_MARGIN_PX + 1, "c"]] })).toEqual({ walk: 1 });
  });

  it("walks toward the nearest critter off screen, left or right", () => {
    expect(critterTarget({ window, critters_at: [[-400, 644, "a"], [1500, 644, "b"]] })).toEqual({ walk: 1 });
    expect(critterTarget({ window, critters_at: [[-100, 644, "a"], [2500, 644, "b"]] })).toEqual({ walk: -1 });
  });

  it("prefers a reachable critter over walking", () => {
    expect(critterTarget({ window, critters_at: [[1500, 644, "b"], [300, 644, "a"]] })).toEqual({ at: [300, 644, "a"] });
  });

  it("live critters but none level with the window: walk right, never stand still", () => {
    expect(critterTarget({ window, critters_at: [[640, -300, "c"], [900, 1200, "d"]] })).toEqual({ walk: 1 });
  });

  it("no live critter, or an old probe: nothing to aim at", () => {
    expect(critterTarget({ window, critters_at: [] })).toEqual({ walk: 0 });
    expect(critterTarget({})).toEqual({ walk: 0 });
  });
});
