// flow start      --game games/<name> [--script answers.json] [--offline]
// flow validate   --game games/<name>
// flow check-plan --game games/<name> [--limit n]
// flow serve      [--port 8787] [--offline]
//
// With ANTHROPIC_API_KEY set (and no --offline), Sonnet phrases the questions
// and Opus writes the brief. Without it the flow runs on its own built-in
// questions and brief, so nothing blocks on a key.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { FlowSession, type Question } from "./engine.ts";
import { ClaudeModel, type FlowModel } from "./model.ts";
import { writeOutputs } from "./outputs.ts";
import { REPO_ROOT } from "./paths.ts";
import { checkPlan } from "./plancheck.ts";
import { runScript, type AnswerScript } from "./script.ts";
import { validateGameDir } from "./schema.ts";
import { createFlowServer, GAME } from "./server.ts";

const USAGE = `usage:
  flow start --game games/<name> [--script answers.json] [--offline]
  flow validate --game games/<name>
  flow check-plan --game games/<name> [--limit n]
  flow serve [--port 8787] [--offline]
`;

function pickModel(offline?: boolean): FlowModel | undefined {
  if (offline) return undefined;
  if (!process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("[flow] ANTHROPIC_API_KEY is not set: using the built-in questions and brief (no model).\n");
    return undefined;
  }
  return new ClaudeModel();
}

export function formatQuestion(q: Question): string {
  const lines = [`[${q.phase} ${q.number}/${q.total}] ${q.text}`];
  if (q.note) lines.unshift(`! ${q.note}`);
  q.options?.forEach((o, i) => lines.push(`  ${String.fromCharCode(97 + i)}) ${o.label}${o.id === q.recommended ? "  (recommended)" : ""}`));
  lines.push(`  Recommended: ${q.recommendedLabel ?? q.recommended}`);
  lines.push(`  Why: ${q.why}`);
  lines.push(`  (Enter or "I don't know" takes the recommended answer)`);
  return lines.join("\n");
}

function gameDirOf(game: string): string {
  return resolve(REPO_ROOT, game);
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        game: { type: "string" },
        script: { type: "string" },
        offline: { type: "boolean" },
        port: { type: "string" },
        limit: { type: "string" },
      },
    }));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  if (cmd === "serve") {
    const port = Number(values.port ?? 8787);
    const server = createFlowServer({ model: pickModel(values.offline) });
    await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
    process.stdout.write(`flow: http://127.0.0.1:${port}/\n`);
    return await new Promise<number>(() => {});
  }
  if (!values.game || !["start", "validate", "check-plan"].includes(cmd)) {
    process.stderr.write(USAGE);
    return 2;
  }
  const game = values.game.replace(/\/+$/, "");
  if (!GAME.test(game)) {
    process.stderr.write('--game must look like "games/<name>" (lower-case letters, digits, dashes)\n');
    return 2;
  }
  const dir = gameDirOf(game);

  if (cmd === "validate") {
    const errs = validateGameDir(dir);
    for (const e of errs) process.stderr.write(`${e.file}: ${e.errors.join("; ")}\n`);
    if (!errs.length) process.stdout.write("GameSoul.md, style-bible.md and plan.json are valid.\n");
    return errs.length ? 1 : 0;
  }

  if (cmd === "check-plan") {
    const results = await checkPlan(dir, { out: mkdtempSync(join(tmpdir(), "bp-flow-plan-")), limit: values.limit ? Number(values.limit) : undefined });
    for (const r of results) process.stdout.write(`${r.id} ${r.status}${r.detail ? `\n${r.detail}` : ""}\n`);
    return results.every((r) => r.status === "passed") ? 0 : 1;
  }

  // start
  const model = pickModel(values.offline);
  let outputs;
  if (values.script) {
    const script: AnswerScript = { ...JSON.parse(readFileSync(values.script, "utf8")), game };
    const run = await runScript(script, { model });
    for (const t of run.transcript) {
      process.stdout.write(`${formatQuestion(t.question)}\n> ${t.answer}\n`);
      if (t.reply.redirect) process.stdout.write(`! ${t.reply.redirect}\n`);
      else if (t.reply.note) process.stdout.write(`  ${t.reply.note}\n`);
    }
    outputs = run.outputs;
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const s = new FlowSession(game, model);
    process.stdout.write("Let's make a game. One question at a time; press Enter to take the recommended answer.\n\n");
    for (let q = await s.question(); q; q = await s.question()) {
      const a = await rl.question(`${formatQuestion(q)}\n> `);
      const r = await s.answer(a);
      if (r.redirect) process.stdout.write(`\n${r.redirect}\n`);
      else if (r.note) process.stdout.write(`${r.note}\n`);
      process.stdout.write("\n");
    }
    rl.close();
    outputs = await s.finish();
  }
  const paths = writeOutputs(dir, outputs);
  process.stdout.write(`\n${outputs.files["GameSoul.md"]}\nWrote:\n${paths.map((p) => `  ${p}`).join("\n")}\n`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("bin/flow.mjs")) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
