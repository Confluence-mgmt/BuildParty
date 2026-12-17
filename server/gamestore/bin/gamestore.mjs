#!/usr/bin/env node
// Entry point for `gamestore ...` (T-28). Runs the TypeScript CLI through tsx.
import { register } from "tsx/esm/api";
register();
const { main } = await import("../src/cli.ts");
process.exitCode = await main(process.argv.slice(2));
