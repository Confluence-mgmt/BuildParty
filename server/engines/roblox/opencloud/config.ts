// T-37: which Roblox Open Cloud features are on. Each needs its own keys
// (environment variables, never in the repo); without every one of them the
// feature is OFF and reports "skipped" with the missing names, and no
// request is made. Mike adds the keys (docs/launch.md, "Needs Mike").
export const API_KEY = "ROBLOX_API_KEY";
export const UNIVERSE_ID = "ROBLOX_UNIVERSE_ID";
export const PLACE_ID = "ROBLOX_PLACE_ID";
export const TEST_PLACE_ID = "ROBLOX_TEST_PLACE_ID";

/** Luau Execution: run the game's specs inside a real (private) test place. */
export const LUAU_KEYS = [API_KEY, UNIVERSE_ID, TEST_PLACE_ID] as const;
/** Place publish: upload the built .rbxl to the group's live place. */
export const PUBLISH_KEYS = [API_KEY, UNIVERSE_ID, PLACE_ID] as const;

export type Env = Record<string, string | undefined>;

export interface OpenCloudKeys {
  apiKey: string;
  universeId: string;
  placeId: string;
}

export type KeysResult = { on: true; keys: OpenCloudKeys } | { on: false; missing: string[]; invalid: string[] };

const ID = /^[1-9]\d{0,15}$/;
/** An API key goes into a header: printable ASCII, no spaces (anything else would make fetch throw with the key in the message). */
const KEY = /^[\x21-\x7e]+$/;

/**
 * The keys for one feature. placeVar says which place id it uses
 * (ROBLOX_PLACE_ID to publish, ROBLOX_TEST_PLACE_ID for test runs). Ids must
 * be plain numbers: they go into request paths.
 */
export function keysFor(placeVar: typeof PLACE_ID | typeof TEST_PLACE_ID, env: Env = process.env): KeysResult {
  const need = [API_KEY, UNIVERSE_ID, placeVar];
  const missing = need.filter((k) => !env[k]?.trim());
  const invalid = [
    ...(env[API_KEY]?.trim() && !KEY.test(env[API_KEY]!.trim()) ? [API_KEY] : []),
    ...[UNIVERSE_ID, placeVar].filter((k) => env[k]?.trim() && !(ID.test(env[k]!.trim()) && Number(env[k]!.trim()) <= Number.MAX_SAFE_INTEGER)),
  ];
  if (missing.length || invalid.length) return { on: false, missing, invalid };
  return { on: true, keys: { apiKey: env[API_KEY]!.trim(), universeId: env[UNIVERSE_ID]!.trim(), placeId: env[placeVar]!.trim() } };
}

/** Plain words for a feature that is off. */
export function offReason(feature: string, r: Extract<KeysResult, { on: false }>): string {
  const parts = [r.missing.length ? `missing ${r.missing.join(", ")}` : "", r.invalid.length ? `${r.invalid.join(", ")} ${r.invalid.length > 1 ? "are" : "is"} not valid (ids: whole numbers; key: printable characters, no spaces)` : ""].filter(Boolean);
  return `${feature} is off: ${parts.join("; ")} (the launch checklist, Needs Mike).`;
}
