/** Usage: tsx scripts/gen-docs.ts [--write]. Prints docs/protocol.md, or writes it. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderProtocolDoc } from "../src/docs.ts";

export const DOC_PATH = fileURLToPath(new URL("../../../docs/protocol.md", import.meta.url));

if (process.argv.includes("--write")) {
  writeFileSync(DOC_PATH, renderProtocolDoc());
  console.log(`wrote ${DOC_PATH}`);
} else {
  process.stdout.write(renderProtocolDoc());
}
