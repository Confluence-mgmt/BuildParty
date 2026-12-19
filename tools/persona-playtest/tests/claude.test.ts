// The live persona and judge with a mocked Anthropic client ($0): what is sent,
// how answers are parsed, and what happens on a refusal or a bad answer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { ClaudeJudge, ClaudePersona, costOf, PERSONA_MODEL, personaSystem } from "../src/claude.ts";
import { consolidate } from "../src/judge.ts";
import type { Turn } from "../src/model.ts";
import { Transcript } from "../src/schema.ts";
import { personas } from "./helpers.ts";

function fakeClient(reply: (body: Record<string, unknown>) => unknown) {
  const calls: Array<Record<string, unknown>> = [];
  const create = async (body: Record<string, unknown>) => {
    calls.push(body);
    return reply(body);
  };
  return { calls, client: { messages: { create }, beta: { messages: { create } } } as unknown as Anthropic };
}

const turn = (): Turn => ({
  persona: personas.get("first-time-phone")!,
  actor: { as: "jordan", name: "Jordan", device: "phone", brief: "Start a party." },
  step: 3, url: "http://localhost:2567/", title: "BuildParty", elements: [{ ref: 0, role: "button", name: "Start a party" }],
  elementsText: '[0] button "Start a party"', aria: '- button "Start a party"', text: "Make games", busy: false, moreBelow: false,
  screenshot: Buffer.from("jpeg"), unchangedFor: 12, history: ["1. click x"], lastError: "ref 4 is not on screen right now",
  chat: [{ from: "host", text: "hi" }], contentLevel: "everyone", stepsLeft: 20,
});

const usage = { input_tokens: 3000, output_tokens: 200, cache_read_input_tokens: 1500, cache_creation_input_tokens: 0 };

test("persona: sends the screenshot, the visible list and the cached persona prompt; parses the act call", async () => {
  const { calls, client } = fakeClient(() => ({
    stop_reason: "tool_use",
    usage,
    content: [{ type: "tool_use", id: "t1", name: "act", input: { thought: "big button", notes: [{ kind: "delight", text: "easy" }], action: { type: "click", ref: 0, text: null }, scores: { fun: 9, clarity: 0.4 } } }],
  }));
  const res = await new ClaudePersona(client).next(turn());
  assert.deepEqual(res.decision.action, { type: "click", ref: 0 });
  assert.deepEqual(res.decision.scores, { fun: 5, clarity: 1 }, "scores clamped to 1..5");
  assert.equal(res.decision.notes[0].kind, "delight");
  assert.ok(Math.abs(res.usage!.cost_usd! - costOf(PERSONA_MODEL, usage)) < 1e-9);
  const body = calls[0];
  assert.equal(body.model, "claude-sonnet-5-5");
  assert.deepEqual(body.tool_choice, { type: "auto" }, "forced tool choice is a 400 on Sonnet 5.5");
  assert.deepEqual(body.output_config, { effort: "low" });
  const system = (body.system as Array<{ text: string; cache_control?: unknown }>)[0];
  assert.ok(system.cache_control, "persona prompt is cached");
  assert.match(system.text, /You can only use what is on screen/);
  assert.match(system.text, /Who you are: Jordan, first time on a phone/);
  assert.match(system.text, /Today: Start a party\./);
  const content = (body.messages as Array<{ content: Array<{ type: string; text?: string }> }>)[0].content;
  assert.equal(content[0].type, "image");
  assert.match(content[1].text!, /\[0\] button "Start a party"/);
  assert.match(content[1].text!, /Your last action didn't work: ref 4/);
  assert.match(content[1].text!, /looked the same for 12 s/);
  assert.match(content[1].text!, /host: hi/);
});

test("persona: a refusal or an answer that doesn't fit the schema becomes a short wait, not a crash", async () => {
  const refused = await new ClaudePersona(fakeClient(() => ({ stop_reason: "refusal", usage, content: [] })).client).next(turn());
  assert.equal(refused.decision.action.type, "wait");
  const bad = await new ClaudePersona(
    fakeClient(() => ({ stop_reason: "tool_use", usage, content: [{ type: "tool_use", id: "t", name: "act", input: { thought: "x", notes: [], action: { type: "teleport" } } }] })).client,
  ).next(turn());
  assert.equal(bad.decision.action.type, "wait");
  assert.equal(bad.decision.thought, "x");
});

test("personaSystem carries every persona field", () => {
  const p = personas.get("party-host")!;
  const text = personaSystem({ persona: p, actor: { as: "host", name: "Priya", device: "desktop" }, contentLevel: "everyone" });
  for (const v of [p.goal, p.talks_like, p.success, "Patience: medium", "Tech comfort: high", "Device: desktop", "content level: everyone"]) assert.ok(text.includes(v), v);
});

test("judge: re-rates and re-words findings, but never lowers a content-level break or trusts 'unknown'", async () => {
  const t = Transcript.parse(JSON.parse(readFileSync(new URL("./fixtures/transcript.json", import.meta.url), "utf8")));
  const { findings } = consolidate(t);
  const { calls, client } = fakeClient(() => ({
    stop_reason: "end_turn",
    usage,
    content: [{ type: "text", text: JSON.stringify({ findings: [
      { id: "F-01", severity: "low", title: "Blood shown to a kid", fix: "Filter it." },
      { id: "F-03", severity: "medium", title: "Lobby takes 36 s with no feedback", fix: "Show a progress line." },
      { id: "F-04", severity: "unknown", title: "", fix: "" },
    ] }) }],
  }));
  const res = await new ClaudeJudge(client).refine(t, findings);
  const by = new Map(res.findings.map((f) => [f.id, f]));
  assert.equal(by.get("F-01")!.severity, "high");
  assert.equal(by.get("F-01")!.title, "Blood shown to a kid");
  assert.equal(by.get("F-03")!.severity, "medium");
  assert.equal(by.get("F-04")!.severity, "low", "unknown keeps the code's rating");
  assert.equal(by.get("F-04")!.title, findings[3].title);
  assert.equal(calls[0].model, "claude-haiku-5-5");
  assert.match(String(calls[0].system), /Nielsen/);
  const bad = await new ClaudeJudge(fakeClient(() => ({ stop_reason: "end_turn", usage, content: [{ type: "text", text: "not json" }] })).client).refine(t, findings);
  assert.deepEqual(bad.findings, findings);
});
