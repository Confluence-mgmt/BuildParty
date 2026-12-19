// T-37: Roblox Open Cloud, OFF until its keys exist (decision 0037).
// status() says which features are on without making a request.
import { keysFor, LUAU_KEYS, offReason, PLACE_ID, PUBLISH_KEYS, TEST_PLACE_ID, type Env } from "./config.ts";

export { OpenCloudClient, OpenCloudError, OPEN_CLOUD, type HttpFetch, type HttpResponse } from "./client.ts";
export { bundleSpecs, scriptPaths, specFiles } from "./bundle.ts";
export { keysFor, LUAU_KEYS, PUBLISH_KEYS } from "./config.ts";
export { runSpecsInPlace, type LuauRunResult } from "./luau.ts";
export { publishPlace, saveTestPlace, uploadPlace, type PublishResult } from "./publish.ts";

export interface OpenCloudStatus {
  publish: { on: boolean; reason: string };
  inPlaceTests: { on: boolean; reason: string };
}

/** Which Open Cloud features are on, and why not. No network. */
export function openCloudStatus(env: Env = process.env): OpenCloudStatus {
  const pub = keysFor(PLACE_ID, env);
  const luau = keysFor(TEST_PLACE_ID, env);
  return {
    publish: pub.on ? { on: true, reason: `on (${PUBLISH_KEYS.join(", ")} set)` } : { on: false, reason: offReason("Roblox publishing", pub) },
    inPlaceTests: luau.on ? { on: true, reason: `on (${LUAU_KEYS.join(", ")} set)` } : { on: false, reason: offReason("Roblox in-place tests", luau) },
  };
}
