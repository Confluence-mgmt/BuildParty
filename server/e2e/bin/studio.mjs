#!/usr/bin/env node
// Entry point for `studio new "<idea>"`. Runs the TypeScript CLI through tsx.
import { register } from "tsx/esm/api";
register();
await import("../src/cli.ts");
