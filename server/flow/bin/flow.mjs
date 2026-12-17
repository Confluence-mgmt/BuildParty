#!/usr/bin/env node
// Entry point for `flow start|validate|check-plan|serve`. Runs the TypeScript CLI through tsx.
import { register } from "tsx/esm/api";
register();
await import("../src/cli.ts");
