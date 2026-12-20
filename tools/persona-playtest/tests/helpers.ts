import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPersonas, parseScenario } from "../src/config.ts";
import type { Decision } from "../src/schema.ts";
import type { Turn } from "../src/model.ts";

export const personas = loadPersonas();

export function scenario(over: Record<string, unknown> = {}) {
  return parseScenario(
    {
      id: "fixture",
      title: "Fixture start flow",
      max_steps: 12,
      max_minutes: 2,
      wait_threshold_s: 2,
      actors: [{ as: "jordan", persona: "first-time-phone", name: "Jordan" }],
      ...over,
    },
    personas,
  );
}

export const tmp = (p = "persona-test-") => mkdtempSync(join(tmpdir(), p));

/** A scripted step that clicks the visible control with this name. */
export const clickNamed = (name: string, thought = `tap ${name}`) => (t: Turn): Decision => {
  const el = t.elements.find((e) => e.name === name);
  if (!el) return { thought: `no ${name}`, notes: [{ kind: "missing", text: `no ${name}`, auto: false }], action: { type: "done", outcome: "gave_up" } };
  return { thought, notes: [], action: { type: "click", ref: el.ref } };
};

export const typeInto = (name: string, text: string) => (t: Turn): Decision => {
  const el = t.elements.find((e) => e.name === name)!;
  return { thought: `type ${text}`, notes: [], action: { type: "type", ref: el.ref, text, submit: false } };
};
