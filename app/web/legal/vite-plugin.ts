import type { Plugin } from "vite";
import { buildReport } from "../../../tools/licenses/licenses.mjs";

const ID = "virtual:bp-licenses";
const RESOLVED = `\0${ID}`;

/**
 * T-42: `import licences from "virtual:bp-licenses"` is the third-party licence
 * report (tools/licenses), built from the repo when the app is built, so the
 * /legal/licenses page always matches what ships. The page loads it lazily.
 */
export function licensesPlugin(): Plugin {
  return {
    name: "bp-licenses",
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    load: (id) => (id === RESOLVED ? `export default ${JSON.stringify(buildReport())};` : undefined),
  };
}
