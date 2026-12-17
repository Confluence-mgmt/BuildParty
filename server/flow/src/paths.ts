import { resolve } from "node:path";

/** Repository root (server/flow/src -> ../../..). */
export const REPO_ROOT = resolve(import.meta.dirname, "../../..");
export const FLOW_ROOT = resolve(import.meta.dirname, "..");
