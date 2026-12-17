import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAgent, parseFrontMatter } from "../src/agents.ts";

test("agent folders load with the right models", () => {
  assert.equal(loadAgent("lead").model, "claude-opus-5-5");
  assert.equal(loadAgent("judge").model, "claude-opus-5-5");
  assert.equal(loadAgent("gameplay-programmer").model, "claude-sonnet-5-5");
});

test("skills from .claude/skills (T-03) are inlined into the prompt", () => {
  const w = loadAgent("gameplay-programmer");
  assert.ok(w.skills.includes("godot"), `skills: ${w.skills} missing: ${w.missingSkills}`);
  assert.match(w.prompt, /<skill name="godot">/);
  assert.match(loadAgent("judge").prompt, /code-blind/);
});

test("front matter parsing", () => {
  const { meta, body } = parseFrontMatter("---\nrole: x\nskills: [a, b]\n---\nHello");
  assert.deepEqual(meta, { role: "x", skills: ["a", "b"] });
  assert.equal(body, "Hello");
});
