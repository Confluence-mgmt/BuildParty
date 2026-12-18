#!/usr/bin/env node
// Entry point for `worker-eval <command>`. Runs the TypeScript CLI through tsx.
import { register } from "tsx/esm/api";
register();
const { main } = await import("../src/cli.ts");
process.exit(await main(process.argv.slice(2)));
