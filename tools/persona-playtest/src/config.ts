// Loads and validates persona files (evals/personas/<id>.md) and scenario
// configs (evals/personas/scenarios/<id>.json). A bad file fails with the file
// name and every problem, so a typo never turns into a silent default.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { PersonaMeta, Scenario, type Persona } from "./schema.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, "../../..");
export const PERSONA_DIR = join(REPO_ROOT, "evals/personas");
export const SCENARIO_DIR = join(PERSONA_DIR, "scenarios");

export class ConfigError extends Error {}

function problems(err: z.ZodError): string {
  return err.issues.map((i) => `  - ${i.path.join(".") || "(file)"}: ${i.message}`).join("\n");
}

/** Front matter is `key: value` lines between two `---` lines; the rest is the prompt. */
export function parsePersona(text: string, file = "(inline)"): Persona {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new ConfigError(`${file}: needs front matter between two --- lines`);
  const meta: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!kv) throw new ConfigError(`${file}: front matter line is not "key: value": ${line}`);
    meta[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, "$1");
  }
  const parsed = PersonaMeta.safeParse(meta);
  if (!parsed.success) throw new ConfigError(`${file}: invalid persona\n${problems(parsed.error)}`);
  const prompt = m[2].trim();
  if (prompt.length < 200) throw new ConfigError(`${file}: the persona prompt (body) is too short to act on`);
  return { ...parsed.data, prompt, file };
}

export function loadPersonas(dir = PERSONA_DIR): Map<string, Persona> {
  const out = new Map<string, Persona>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md").sort()) {
    const p = parsePersona(readFileSync(join(dir, f), "utf8"), join(dir, f));
    if (`${p.id}.md` !== f) throw new ConfigError(`${f}: id "${p.id}" must match the file name`);
    out.set(p.id, p);
  }
  return out;
}

export function parseScenario(raw: unknown, personas: Map<string, Persona>, file = "(inline)"): Scenario {
  const parsed = Scenario.safeParse(raw);
  if (!parsed.success) throw new ConfigError(`${file}: invalid scenario\n${problems(parsed.error)}`);
  const unknown = parsed.data.actors.filter((a) => !personas.has(a.persona)).map((a) => a.persona);
  if (unknown.length) throw new ConfigError(`${file}: unknown persona(s): ${unknown.join(", ")} (have: ${[...personas.keys()].join(", ")})`);
  return parsed.data;
}

export function loadScenario(idOrPath: string, personas: Map<string, Persona>): Scenario {
  const file = existsSync(idOrPath) ? idOrPath : join(SCENARIO_DIR, `${idOrPath}.json`);
  if (!existsSync(file)) {
    const have = existsSync(SCENARIO_DIR) ? readdirSync(SCENARIO_DIR).map((f) => f.replace(/\.json$/, "")).join(", ") : "none";
    throw new ConfigError(`no scenario "${idOrPath}" (have: ${have})`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new ConfigError(`${file}: not valid JSON: ${(e as Error).message}`);
  }
  return parseScenario(raw, personas, file);
}

export function listScenarios(): string[] {
  return readdirSync(SCENARIO_DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();
}
