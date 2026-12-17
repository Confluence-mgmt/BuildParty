import { describe, expect, it } from "vitest";
import { applyPatch } from "../../party/src/lib/patch";

describe("applyPatch (JSON Patch subset from the protocol: add, remove, replace)", () => {
  const doc = { cards: [{ id: "a", votes: {} as Record<string, number> }], party: { phase: "lobby" } };

  it("replaces a nested value without mutating the input", () => {
    const out = applyPatch(doc, [{ op: "replace", path: "/party/phase", value: "ideate" }]);
    expect(out.party.phase).toBe("ideate");
    expect(doc.party.phase).toBe("lobby");
  });

  it("adds to objects and appends to arrays with -", () => {
    const out = applyPatch(doc, [
      { op: "add", path: "/cards/0/votes/m1", value: 1 },
      { op: "add", path: "/cards/-", value: { id: "b", votes: {} } },
    ]);
    expect(out.cards[0]!.votes).toEqual({ m1: 1 });
    expect(out.cards.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("inserts into arrays at an index and removes", () => {
    const out = applyPatch({ xs: [1, 3] }, [
      { op: "add", path: "/xs/1", value: 2 },
      { op: "remove", path: "/xs/0" },
    ]);
    expect(out.xs).toEqual([2, 3]);
    const o2 = applyPatch({ a: { b: 1, c: 2 } }, [{ op: "remove", path: "/a/b" }]);
    expect(o2).toEqual({ a: { c: 2 } });
  });

  it("decodes ~1 and ~0 in pointers", () => {
    const out = applyPatch({ m: {} as Record<string, number> }, [{ op: "add", path: "/m/a~1b~0c", value: 1 }]);
    expect(out.m).toEqual({ "a/b~c": 1 });
  });

  it("replaces the whole document with an empty path", () => {
    expect(applyPatch({ a: 1 }, [{ op: "replace", path: "", value: { a: 2 } }])).toEqual({ a: 2 });
  });

  it("refuses prototype paths and odd array indexes", () => {
    expect(() => applyPatch({}, [{ op: "add", path: "/__proto__/polluted", value: 1 }])).toThrow();
    expect(() => applyPatch({ a: {} }, [{ op: "add", path: "/a/constructor/x", value: 1 }])).toThrow();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(() => applyPatch({ xs: [1] }, [{ op: "replace", path: "/xs/01", value: 2 }])).toThrow();
    expect(() => applyPatch({ xs: [1] }, [{ op: "replace", path: "/xs/", value: 2 }])).toThrow();
  });

  it("throws on a path that does not exist", () => {
    expect(() => applyPatch(doc, [{ op: "replace", path: "/nope/x", value: 1 }])).toThrow();
  });
});
