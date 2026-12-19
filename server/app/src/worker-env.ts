/**
 * T-47: the worker child's fixed environment. Kept apart from workers.ts
 * (which spawns the child) so the T-26b spawn lint sees no engine names
 * next to a spawn: nothing here starts a process.
 */
import { SECRETISH } from "../../harness/src/jail.ts";

/** Exact names a worker child may inherit (besides the BP_ and proxy ones below). */
const ENV_ALLOW = [
  "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ", "TMPDIR", "DISPLAY", "XAUTHORITY", "XDG_DATA_HOME",
  "NODE_ENV", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "GODOT", "CI",
  // BuildParty settings a worker run reads (a fixed list: no prefix match, so nothing a model or party content names gets in).
  "BP_GODOT", "BP_GODOT_CACHE", "BP_SANDBOX", "BP_SANDBOX_SOCKET", "BP_SANDBOX_WORKER_COMMANDS", "BP_SANDBOX_TOOL_ROOTS", "BP_REVIEWER", "BP_CONTRACTS", "BP_WORK_ROOT", "BP_LIVE",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy",
];
/** The one secret a worker needs: its own model key. ANTHROPIC_BASE_URL may point it at a proxy. */
const ENV_MODEL = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"];

/**
 * The worker child's environment: a fixed allow list (never LD_PRELOAD,
 * BASH_ENV or anything else by pattern) and the model key. Never the app's other secrets
 * (Cloudflare, R2, session or world keys, admin ids, Sentry...).
 */
export function workerEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (ENV_MODEL.includes(k)) out[k] = v;
    else if (ENV_ALLOW.includes(k) && !SECRETISH.test(k)) out[k] = v;
  }
  out.BP_WORKERS = "real";
  return out;
}
