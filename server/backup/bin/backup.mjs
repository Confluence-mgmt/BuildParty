#!/usr/bin/env node
// Entry point for `backup ...` (T-40). Runs the TypeScript CLI through tsx.
// tsx comes from the party server (server/app), which every install has (the
// image only installs server/app's packages, not server/backup's); this
// package's own copy is a fallback for a checkout without server/app.
// node:sqlite (the online backup API) is marked experimental on Node 22; its
// one-line warning is not news to whoever runs a restore, so it is dropped.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (String(w).includes("SQLite is an experimental") ? undefined : emit.call(process, w, ...rest));

let api;
for (const from of ["../../app/package.json", "../package.json"]) {
  try {
    api = createRequire(new URL(from, import.meta.url)).resolve("tsx/esm/api");
    break;
  } catch {
    // try the next place
  }
}
if (!api) {
  console.error("backup: tsx not found; run npm ci in server/app (or server/backup)");
  process.exit(1);
}
const { register } = await import(pathToFileURL(api).href);
register();
const { main } = await import("../src/cli.ts");
process.exitCode = await main(process.argv.slice(2));
