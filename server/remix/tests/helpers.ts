import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One file's text from a zip (unzip -p). */
export function readZipFile(zip: Buffer, name: string): string {
  const d = mkdtempSync(join(tmpdir(), "bp-remix-zip-"));
  writeFileSync(join(d, "x.zip"), zip);
  const r = spawnSync("unzip", ["-p", join(d, "x.zip"), name], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`unzip ${name}: ${r.stderr}`);
  return r.stdout;
}
