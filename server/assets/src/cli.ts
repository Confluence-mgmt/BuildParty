// assets generate --game games/<slug> --kind sprite --prompt "..." [--name hero]
//                 [--size 128x128] [--transparent | --opaque] [--budget 1]
// assets list --game games/<slug>
//
// The style bible is the game's .buildparty/style-bible.md. The budget is the
// party's image budget in dollars; what the manifest already spent counts
// against it, so separate calls share one budget. Prints the record as JSON.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { AssetBudget, DEFAULT_PARTY_ASSET_BUDGET } from "./budget.ts";
import { readManifest } from "./manifest.ts";
import { AssetRouter } from "./router.ts";
import { KINDS, type AssetKind } from "./types.ts";

const usage = `usage:
  assets generate --game <dir> --kind <${KINDS.join("|")}> --prompt "<what>" [--name <file name>] [--size WxH] [--transparent|--opaque] [--budget <usd>]
  assets list --game <dir>`;

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      game: { type: "string" },
      kind: { type: "string" },
      prompt: { type: "string" },
      name: { type: "string" },
      size: { type: "string" },
      transparent: { type: "boolean" },
      opaque: { type: "boolean" },
      budget: { type: "string" },
    },
  });
  if (!values.game) {
    process.stderr.write(`${usage}\n`);
    return 2;
  }
  const gameDir = resolve(values.game);
  if (cmd === "list") {
    process.stdout.write(JSON.stringify(readManifest(gameDir), null, 2) + "\n");
    return 0;
  }
  if (cmd !== "generate" || !values.kind || !values.prompt) {
    process.stderr.write(`${usage}\n`);
    return 2;
  }
  if (!KINDS.includes(values.kind as AssetKind)) throw new Error(`--kind must be one of ${KINDS.join(", ")}`);
  const biblePath = join(gameDir, ".buildparty", "style-bible.md");
  if (!existsSync(biblePath)) throw new Error(`${biblePath} is missing: assets follow the group's style bible`);
  let size: { width: number; height: number } | undefined;
  if (values.size) {
    const m = /^(\d+)x(\d+)$/.exec(values.size);
    if (!m) throw new Error("--size is WIDTHxHEIGHT, e.g. 128x128");
    size = { width: Number(m[1]), height: Number(m[2]) };
  }
  const budget = new AssetBudget(values.budget ? Number(values.budget) : DEFAULT_PARTY_ASSET_BUDGET);
  budget.charge(readManifest(gameDir).assets.reduce((s, a) => s + a.cost, 0));
  const router = new AssetRouter({ gameDir, budget });
  const rec = await router.generate({
    kind: values.kind as AssetKind,
    prompt: values.prompt,
    styleBible: readFileSync(biblePath, "utf8"),
    size,
    transparent: values.transparent ? true : values.opaque ? false : undefined,
    name: values.name,
  });
  process.stdout.write(JSON.stringify({ ...rec, budgetLeft: Number(budget.left.toFixed(4)) }, null, 2) + "\n");
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`assets: ${(e as Error).message}\n`);
    process.exit(1);
  },
);
