#!/usr/bin/env node
// Entry point for `backup ...` (T-40). Runs the TypeScript CLI through tsx.
// node:sqlite (the online backup API) is marked experimental on Node 22; its
// one-line warning is not news to whoever runs a restore, so it is dropped.
const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (String(w).includes("SQLite is an experimental") ? undefined : emit.call(process, w, ...rest));
const { register } = await import("tsx/esm/api");
register();
const { main } = await import("../src/cli.ts");
process.exitCode = await main(process.argv.slice(2));
