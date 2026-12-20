// T-96: the party-run marker picks the run and, optionally, real role models.
import { describe, expect, it } from "vitest";
import { partyRunMarker, roleModels } from "../world-e2e/party-run-marker";

describe("party-run marker", () => {
  it("a bare number is the run, with the scripted role models", () => {
    expect(partyRunMarker("3\n")).toEqual({ n: 3, models: "fake", set: "t94" });
  });

  it("'live-models' after the number asks for real Director, Producer and buddy models", () => {
    expect(partyRunMarker("4 live-models\n")).toEqual({ n: 4, models: "live", set: "t94" });
  });

  it("no marker, or not a number, is no run", () => {
    expect(partyRunMarker("")).toEqual({ n: 0, models: "fake", set: "t94" });
    expect(partyRunMarker("live-models")).toEqual({ n: 0, models: "fake", set: "t94" });
  });

  it("'s<n>' picks the stricter T-96 scenario set", () => {
    expect(partyRunMarker("s7 live-models")).toEqual({ n: 7, models: "live", set: "strict" });
    expect(partyRunMarker("s2")).toEqual({ n: 2, models: "fake", set: "strict" });
  });

  it("an unknown word is an error, not a silent scripted run", () => {
    expect(() => partyRunMarker("2 live-model")).toThrow(/live-models/);
  });

  it("real role models only spend in the live variant", () => {
    expect(roleModels({ live: true, marker: "live" })).toBe("live");
    expect(roleModels({ live: false, marker: "live" })).toBe("fake");
    expect(roleModels({ live: true, marker: "fake" })).toBe("fake");
  });
});
