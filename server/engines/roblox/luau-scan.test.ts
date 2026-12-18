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
  });
});
