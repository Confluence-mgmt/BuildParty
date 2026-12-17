// gamestore <command> --store <dir> ...
//   migrate --repo <BuildParty clone> [--ref <ref>]... [--dry-run]
//       studio games from games/<slug> on studio/* branches into the store
//   adopt                    party game folders under --store become store games
//   list                     games and their versions
//   export --id <id> [--version <tag>] --out <file.zip>
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { exportGame } from "./export.ts";
import { adoptFolders, migrateFromMonorepo } from "./migrate.ts";
import { GameStore } from "./store.ts";

const USAGE = `usage: gamestore migrate --store <dir> --repo <clone> [--ref <ref>]... [--dry-run]
       gamestore adopt   --store <dir>
       gamestore list    --store <dir>
       gamestore export  --store <dir> --id <id> [--version <tag>] --out <file.zip>
`;

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        store: { type: "string" },
        repo: { type: "string" },
        ref: { type: "string", multiple: true },
        "dry-run": { type: "boolean" },
        id: { type: "string" },
        version: { type: "string" },
        out: { type: "string" },
      },
    }));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  if (!values.store) {
    process.stderr.write(USAGE);
    return 2;
  }
  const store = new GameStore({ root: values.store });
  if (cmd === "migrate") {
    if (!values.repo) return (process.stderr.write(USAGE), 2);
    const r = migrateFromMonorepo(store, { repo: values.repo, refs: values.ref, dryRun: values["dry-run"] });
    process.stdout.write(JSON.stringify(r, null, 2) + "\n");
    return r.some((i) => i.status === "failed") ? 1 : 0;
  }
  if (cmd === "adopt") {
    const r = adoptFolders(store);
    process.stdout.write(JSON.stringify(r, null, 2) + "\n");
    return r.some((i) => i.status === "failed") ? 1 : 0;
  }
  if (cmd === "list") {
    const r = store.list().map((m) => ({ ...m, versions: store.listVersions(m.id) }));
    process.stdout.write(JSON.stringify(r, null, 2) + "\n");
    return 0;
  }
  if (cmd === "export") {
    if (!values.id || !values.out) return (process.stderr.write(USAGE), 2);
    const r = await exportGame(store, values.id, values.version);
    writeFileSync(values.out, r.zip);
    process.stdout.write(`${values.out} (${r.zip.length} bytes, ${r.version} at ${r.commit.slice(0, 12)})\n`);
    return 0;
  }
  process.stderr.write(USAGE);
  return 2;
}

// Run through bin/gamestore.mjs.
