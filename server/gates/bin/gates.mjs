#!/usr/bin/env node
// Entry point for `gates run ...` and `gates check ...`. Runs the TypeScript CLI through tsx.
import { register } from "tsx/esm/api";
register();
await import("../src/cli.ts");
