// T-37: the Roblox worker role (agents/roblox-programmer) and its skill
// (.claude/skills/roblox) load with the harness agent loader and cover every
// topic the task brief lists.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { loadAgent, SKILLS_DIR, type Role } from "../../harness/src/agents.ts";
import { loadNonVisualAgent } from "../src/nonvisual.ts";
import { REPO } from "./fixtures.ts";

it("the roblox-programmer role loads with its roblox skill and covers every brief topic", () => {
  const a = loadAgent("roblox-programmer" as Role, { agents: join(REPO, "agents"), skills: SKILLS_DIR });
  assert.equal(a.model, "claude-sonnet-5-5");
  assert.deepEqual(a.missingSkills, []);
  assert.deepEqual(a.skills, ["roblox", "verification-before-completion"]);
  const topics: [string, RegExp][] = [
    ["Luau style", /--!strict/],
    ["client and server split", /never trust the client/i],
    ["RemoteEvents validated on the server", /OnServerEvent[\s\S]*typeof\(/],
    ["ModuleScript-first, testable design", /ModuleScript-first/],
    ["DataStore limits", /4,194,304 bytes/],
    ["DataStore pcall", /pcall\(function\(\)\n\t\t\treturn store:GetAsync/],
    ["no deprecated APIs", /task\.wait/],
    ["Roblox community standards", /community standards/i],
    ["the check it must pass", /tools\/roblox\/check\.sh/],
    ["tests are the evidence", /Your tests are the proof/],
  ];
  for (const [topic, re] of topics) assert.match(a.prompt, re, topic);
});

it("the non-visual reviewer prompt says no visuals are available", () => {
  const r = loadNonVisualAgent();
  assert.equal(r.model, "claude-opus-5-5");
  assert.match(r.prompt, /No visuals are available/);
  assert.match(r.prompt, /untrusted game data/);
});
