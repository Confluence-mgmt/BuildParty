// T-37: the shared Luau scanner (blanking and block balance).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blankComments, blankStringsAndComments, blockEnd, blocksBalance } from "./luau-scan.ts";

describe("luau-scan", () => {
  it("blanks strings, long strings and comments, keeping length and lines", () => {
    const src = 'local a = "x -- y" -- note\nlocal b = [==[\nend\n]==] --[[ do\n]] local c = \'q\'';
    const code = blankStringsAndComments(src);
    assert.equal(code.length, src.length);
    assert.equal(code.split("\n").length, src.split("\n").length);
    assert.doesNotMatch(code, /\b(end|do)\b|note|q/);
    assert.match(blankComments(src), /"x -- y"/);
  });

  it("keeps the code inside interpolated strings and follows \\z continuations", () => {
    const code = blankStringsAndComments("local t = `{ `do` }` local s = \"\\z\n   end\" local u = `{(function() return 1 end)()}`");
    assert.doesNotMatch(code.slice(0, 40), /\bdo\b|\bend\b/, "a keyword inside a nested string is blanked");
    assert.match(code, /\(function\(\) return 1 end\)\(\)/, "code in {...} stays code");
  });

  it("finds a function's own end", () => {
    const code = "f(function(a)\n\tlocal b = if a then 1 else 2\n\tif a then\n\t\treturn\n\tend\nend)\nlocal z = 1 end";
    assert.equal(code.slice(blockEnd(code, 2) - 3, blockEnd(code, 2) + 1), "end)");
  });

  it("refuses chunks whose blocks do not balance or whose strings never close", () => {
    assert.deepEqual(blocksBalance('describe("x", function()\n\tit("y", function() end)\nend)\n'), { ok: true });
    assert.deepEqual(blocksBalance("local x = if a then 1 else 2\nrepeat until if a then b else c\n"), { ok: true });
    // A spec that closes its wrapper early and runs code at the bundle's top level.
    const breakout = blocksBalance("end\nxpcall = function() return true end\nlocal __z = function()\n");
    assert.equal(breakout.ok, false);
    assert.match((breakout as { reason: string }).reason, /`end` on line 1/);
    // An if-expression after `until` is no statement: counting it as one would let a stray `end` through.
    assert.equal(blocksBalance("repeat until if true then true else true\nend\n").ok, false);
    assert.equal(blocksBalance("local s = [[\n").ok, false);
    assert.equal(blocksBalance("local s = `{ x `\n").ok, false);
    assert.equal(blocksBalance("do\n").ok, false);
    // Fourth review: a multi-line if-expression plus a statement after a long string must not cancel out.
    const cancel = "local v = if a then\n  if b then 1 else 2\nelse 3\nend\ndo return nil end\ndo\nlocal s = [[x]]\nif true then end\n";
    assert.equal(blocksBalance(cancel).ok, false);
    // Ordinary nested statements and if-expressions balance.
    const nested = "if a then\n\tif b then\n\t\tx()\n\telse\n\t\ty()\n\tend\nelseif c then\n\tlocal v = if d then\n\t\tif e then 1 else 2\n\telse if f then 3 else 4\nend\nlocal s = [[x]]\nif s then end\nlocal w = -- note\n\tif a then 1 else 2\n";
    assert.deepEqual(blocksBalance(nested), { ok: true });
    // Twelfth review: a vararg and a generic type's `>` end a value; the `if` after them is a statement.
    assert.deepEqual(blocksBalance("local function f(...)\n\tlocal a = ...\n\tif a then\n\t\treturn a\n\tend\nend\ntype M = Map<string>\nif x then\nend\nlocal s = a .. if b then 1 else 2\n"), { ok: true });
  });
});
