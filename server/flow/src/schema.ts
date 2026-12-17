// JSON Schema validation for the three output files (ajv, draft 2020-12).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { FLOW_ROOT } from "./paths.ts";
import { OUTPUT_DIR, parseGameSoul, parseStyleBible } from "./outputs.ts";

export type SchemaName = "gamesoul" | "style-bible" | "plan";

const ajv = new Ajv2020({ allErrors: true, strict: true });
const validators = new Map<SchemaName, ReturnType<typeof ajv.compile>>();

function validator(name: SchemaName) {
  let v = validators.get(name);
  if (!v) {
    v = ajv.compile(JSON.parse(readFileSync(join(FLOW_ROOT, "schema", `${name}.schema.json`), "utf8")));
    validators.set(name, v);
  }
  return v;
}

/** Schema errors as readable strings; empty when valid. */
export function validate(name: SchemaName, data: unknown): string[] {
  const v = validator(name);
  if (v(data)) return [];
  return (v.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}${e.params && "allowedValues" in e.params ? ` (${(e.params.allowedValues as unknown[]).join(", ")})` : ""}`);
}

export interface FileErrors {
  file: string;
  errors: string[];
}

/** Validate <gameDir>/.buildparty/{GameSoul.md, style-bible.md, plan.json}. Empty when all are valid. */
export function validateGameDir(gameDir: string): FileErrors[] {
  const out: FileErrors[] = [];
  const read = (f: string) => {
    const p = join(gameDir, OUTPUT_DIR, f);
    return existsSync(p) ? readFileSync(p, "utf8") : undefined;
  };
  const checks: [string, SchemaName, (t: string) => unknown][] = [
    ["GameSoul.md", "gamesoul", parseGameSoul],
    ["style-bible.md", "style-bible", parseStyleBible],
    ["plan.json", "plan", (t) => JSON.parse(t)],
  ];
  for (const [file, schema, parse] of checks) {
    const t = read(file);
    if (t === undefined) {
      out.push({ file, errors: ["missing"] });
      continue;
    }
    let data: unknown;
    try {
      data = parse(t);
    } catch (e) {
      out.push({ file, errors: [(e as Error).message] });
      continue;
    }
    const errors = validate(schema, data);
    if (errors.length) out.push({ file, errors });
  }
  return out;
}
