// T-26b: the world e2e's propagation check needs every instance, not the last one.
import { describe, expect, it } from "vitest";
import { disagreeing, everyInstanceAgrees } from "../world-e2e/probe-check";

describe("world probe: every instance must match", () => {
  it("passes when every hero and critter runs the change", () => {
    const p = { tuning: { jump_velocity: -760, critter_speed: 30 }, instances: { jump_velocity: [-760, -760, -760], critter_speed: [30, 30], player_speed: [] } };
    expect(everyInstanceAgrees(p)).toBe(true);
    expect(disagreeing(p)).toEqual([]);
  });

  it("one mismatched hero or critter fails", () => {
    // The probe reports null when instances disagree; one old critter among new ones.
    const critter = { tuning: { critter_speed: null }, instances: { critter_speed: [30, 55, 30] } };
    expect(everyInstanceAgrees(critter)).toBe(false);
    expect(disagreeing(critter)).toEqual(["critter_speed: [30,55,30]"]);
    // Even if a probe claimed agreement, the instances decide.
    const hero = { tuning: { jump_velocity: -760 }, instances: { jump_velocity: [-760, -560] } };
    expect(everyInstanceAgrees(hero)).toBe(false);
  });

  it("an old probe without instances never counts", () => {
    expect(everyInstanceAgrees({ tuning: { jump_velocity: -760 } })).toBe(false);
  });
});
