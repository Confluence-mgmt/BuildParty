// Where things live. Every path into another BuildParty module is here, so a
// refactor (T-34 moves server/harness into server/engines) changes one file.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TOOL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(TOOL_DIR, "../..");
export const EVALS_DIR = join(REPO_ROOT, "evals/worker");
export const TASKS_DIR = join(EVALS_DIR, "tasks");
export const BASES_FILE = join(EVALS_DIR, "bases.json");
export const BASE_FILES_DIR = join(EVALS_DIR, "bases");
export const RUNNER_GD = join(TOOL_DIR, "godot/eval_runner.gd");
export const API_GD = join(TOOL_DIR, "godot/eval_api.gd");
export const BUILD_DIR = join(REPO_ROOT, "build/worker-eval");
export const RESULTS_DOC = join(REPO_ROOT, "docs/worker-eval-results.md");
export const SPEND_LOG = join(REPO_ROOT, "docs/spend-log.md");
export const INSTALL_GODOT = join(REPO_ROOT, "scripts/ci/install-godot.sh");
export const VENDOR_SYNC = join(REPO_ROOT, "scripts/vendor/sync.sh");
