// T-96: the stricter party-run bar (coordinator audit, Dec 19): a request must change what it asked for,
// the game must keep the friends' pitch, and the buddy's ask-back must not be the built-in fallback.
import { describe, expect, it } from "vitest";
import { builtInAskBack, effectOk, hueShare, pitchKept, type Measure } from "../world-e2e/strict-bar";

const m = (x: Partial<Measure>): Measure => ({ heroSpeed: 200, heroJump: 500, othersSpeed: 60, heroSize: 32, census: {}, hues: {}, ...x });

describe("strict bar: a request changes what it asked for", () => {
  it("speed, jump and other bodies need a real change (15%, 10%, 15%)", () => {
    expect(effectOk({ hero: "faster" }, m({}), m({ heroSpeed: 240 })).ok).toBe(true);
    expect(effectOk({ hero: "faster" }, m({}), m({ heroSpeed: 210 })).ok).toBe(false);
    expect(effectOk({ hero: "slower" }, m({}), m({ heroSpeed: 150 })).ok).toBe(true);
    expect(effectOk({ hero: "higher-jump" }, m({}), m({ heroJump: 560 })).ok).toBe(true);
    expect(effectOk({ hero: "higher-jump" }, m({}), m({ heroJump: 520 })).ok).toBe(false);
    expect(effectOk({ others: "slower" }, m({}), m({ othersSpeed: 40 })).ok).toBe(true);
    expect(effectOk({ others: "slower" }, m({}), m({ othersSpeed: 58 })).ok).toBe(false);
    expect(effectOk({ others: "faster" }, m({}), m({ othersSpeed: 80 })).ok).toBe(true);
    // Nothing moving before is not a pass.
    expect(effectOk({ others: "slower" }, m({ othersSpeed: 0 }), m({ othersSpeed: 0 })).ok).toBe(false);
    expect(effectOk({ hero: "bigger" }, m({}), m({ heroSize: 60 })).ok).toBe(true);
    expect(effectOk({ hero: "bigger" }, m({}), m({ heroSize: 36 })).ok).toBe(false);
  });

  it("a new object: more nodes whose name or script matches than before", () => {
    expect(effectOk({ adds: "star" }, m({ census: { coin: 9 } }), m({ census: { coin: 9, star: 3 } })).ok).toBe(true);
    expect(effectOk({ adds: "shield" }, m({ census: { shield: 1 } }), m({ census: { shield: 1 } })).ok).toBe(false);
    expect(effectOk({ adds: "spring|bounce" }, m({}), m({ census: { bounce_pad: 2 } })).ok).toBe(true);
  });

  it("a colour: at least 10% more of the screen in that hue", () => {
    expect(effectOk({ colour: "purple" }, m({ hues: { blue: 0.5 } }), m({ hues: { purple: 0.45 } })).ok).toBe(true);
    expect(effectOk({ colour: "purple" }, m({ hues: { purple: 0.05 } }), m({ hues: { purple: 0.1 } })).ok).toBe(false);
  });

  it("hue buckets from pixels: saturated pixels only, by name", () => {
    const px = [
      [128, 0, 200], [128, 0, 200], [255, 140, 0], [20, 20, 20], [200, 200, 200], [0, 160, 0], [0, 40, 200], [255, 215, 0],
    ] as [number, number, number][];
    const h = hueShare(px);
    expect(h.purple).toBeCloseTo(2 / 8);
    expect(h.orange).toBeCloseTo(1 / 8);
    expect(h.green).toBeCloseTo(1 / 8);
    expect(h.blue).toBeCloseTo(1 / 8);
    expect(h.yellow).toBeCloseTo(1 / 8);
    // A dark navy ground still reads as blue (strict run 4); near-black does not.
    expect(hueShare([[5, 8, 25], [2, 2, 4]]).blue).toBeCloseTo(1 / 2);
  });
});

describe("strict bar: the friends' game, the buddy's own words", () => {
  const pitches = ["A co-op platformer where we jump across glowing mushroom caves", "Stomp critters and grab coins", "A race over spikes"];
  it("the game keeps words from the pitches; a canned title does not", () => {
    expect(pitchKept({ name: "Glowcap Dash", pitch: "Friends race through glowing mushroom caves stomping critters" }, pitches).ok).toBe(true);
    expect(pitchKept({ name: "Moonlit Garden Run Plus Friends", pitch: "A cosy run through a moonlit garden" }, pitches).ok).toBe(false);
    // Series 3's runs: the pitch line kept the friends' words, but the title was the fake buddy's canned one.
    expect(pitchKept({ name: "Moonlit Garden Run Plus Friends", pitch: "A platformer where we stomp critters and grab coins in glowing mushroom caves" }, pitches)).toMatchObject({ ok: false, canned: "Moonlit Garden Run" });
  });
  it("the built-in ask-back wording is spotted", () => {
    expect(builtInAskBack('Send "make the hero run faster" to the studio?')).toBe(true);
    expect(builtInAskBack("Want me to make your hero zip along faster? I can send that to the studio.")).toBe(false);
  });
});
