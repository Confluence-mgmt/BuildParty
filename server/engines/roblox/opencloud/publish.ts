// T-37: Roblox Open Cloud place publishing, OFF until its keys exist
// (ROBLOX_API_KEY, ROBLOX_UNIVERSE_ID, ROBLOX_PLACE_ID). Follows Roblox's
// current place-publishing guide (create.roblox.com/docs/cloud/guides/
// usage-place-publishing, read Dec 2026): PATCH /assets/v1/assets/{placeId}
// with a multipart body (a "request" JSON part with assetType "Place" and
// published true or false, and a "fileContent" part holding the place
// file: application/octet-stream for .rbxl, application/xml for .rbxlx),
// then poll the returned operation until done; the new version number is
// its revisionId. API key scope: universe:publish (publish) or
// universe-places:write (save only, used for the private test place).
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { OpenCloudClient, OpenCloudError, type HttpFetch } from "./client.ts";
import { keysFor, offReason, PLACE_ID, TEST_PLACE_ID, type Env, type OpenCloudKeys } from "./config.ts";

/** Biggest place file we send (Roblox refuses large places anyway). */
export const MAX_PLACE_BYTES = 100 * 1024 * 1024;

export type PublishResult =
  | { status: "skipped"; reason: string; missing: string[] }
  | { status: "published" | "saved"; universeId: string; placeId: string; version: number; url: string }
  | { status: "failed"; reason: string };

export interface PublishOptions {
  env?: Env;
  fetch?: HttpFetch;
  sleep?: (ms: number) => Promise<void>;
  /** Poll the operation this often. Default 2 s. */
  pollMs?: number;
  /** Give up after this long. Default 5 min. */
  timeoutMs?: number;
}

interface Operation {
  path?: string;
  done?: boolean;
  response?: { revisionId?: string | number; path?: string };
  error?: { code?: number | string; message?: string };
}

/**
 * Upload a place file to placeId. published: true makes it the live version;
 * false only saves it (a test place's new version).
 */
export async function uploadPlace(client: OpenCloudClient, keys: OpenCloudKeys, placeFile: string, published: boolean, o: PublishOptions = {}): Promise<number> {
  if (!/\.rbxlx?$/.test(placeFile)) throw new OpenCloudError(`${basename(placeFile)} is not a place file (.rbxl or .rbxlx)`);
  if (!existsSync(placeFile)) throw new OpenCloudError(`no place file at ${placeFile}`);
  const size = statSync(placeFile).size;
  if (size === 0 || size > MAX_PLACE_BYTES) throw new OpenCloudError(`the place file is ${size} bytes (1 byte to ${MAX_PLACE_BYTES})`);
  const form = new FormData();
  form.append("request", JSON.stringify({ assetId: Number(keys.placeId), assetType: "Place", published }));
  const type = placeFile.endsWith(".rbxlx") ? "application/xml" : "application/octet-stream";
  form.append("fileContent", new Blob([readFileSync(placeFile)], { type }), basename(placeFile));
  const op = await client.request<Operation>("PATCH", `/assets/v1/assets/${keys.placeId}`, form);
  const done = await waitOperation(client, op, o);
  const v = Number(done.response?.revisionId);
  if (!Number.isInteger(v) || v <= 0) throw new OpenCloudError(`the upload finished without a version number`);
  return v;
}

async function waitOperation(client: OpenCloudClient, first: Operation, o: PublishOptions): Promise<Operation> {
  const deadline = Date.now() + (o.timeoutMs ?? 5 * 60_000);
  let op = first;
  for (;;) {
    if (op.error) throw new OpenCloudError(`Roblox refused the place: ${op.error.message ?? op.error.code ?? "unknown error"}`);
    if (op.done) return op;
    const id = op.path?.match(/^operations\/([\w-]+)$/)?.[1];
    if (!id) throw new OpenCloudError(`unexpected upload answer (no operation path)`);
    if (Date.now() > deadline) throw new OpenCloudError(`the upload did not finish in time (operation ${id})`);
    await client.sleep(o.pollMs ?? 2000);
    op = { path: op.path, ...(await client.request<Operation>("GET", `/assets/v1/operations/${id}`)) };
  }
}

/** Publish the group's built place (adapter.export(game, "rbxl", out)) to their Roblox place. Off without keys. */
export async function publishPlace(placeFile: string, o: PublishOptions = {}): Promise<PublishResult> {
  return sendPlace(placeFile, PLACE_ID, true, "Roblox publishing", o);
}

/** Save (not publish) a place file as a new version of the private test place. Off without keys. Used by Luau test runs. */
export async function saveTestPlace(placeFile: string, o: PublishOptions = {}): Promise<PublishResult> {
  return sendPlace(placeFile, TEST_PLACE_ID, false, "Roblox in-place tests", o);
}

async function sendPlace(placeFile: string, placeVar: typeof PLACE_ID | typeof TEST_PLACE_ID, published: boolean, feature: string, o: PublishOptions): Promise<PublishResult> {
  const k = keysFor(placeVar, o.env);
  if (!k.on) return { status: "skipped", reason: offReason(feature, k), missing: [...k.missing, ...k.invalid] };
  const client = new OpenCloudClient({ apiKey: k.keys.apiKey, fetch: o.fetch, sleep: o.sleep });
  try {
    const version = await uploadPlace(client, k.keys, placeFile, published, o);
    return {
      status: published ? "published" : "saved", universeId: k.keys.universeId, placeId: k.keys.placeId, version,
      url: `https://www.roblox.com/games/${k.keys.placeId}`,
    };
  } catch (e) {
    return { status: "failed", reason: (e as Error).message };
  }
}
