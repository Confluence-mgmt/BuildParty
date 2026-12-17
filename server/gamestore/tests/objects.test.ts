import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { LocalObjectStore, objectStoreFromEnv, R2ObjectStore, signV4 } from "../src/objects.ts";
import { GameStore } from "../src/store.ts";
import { newStore, tinyKit, tmp, write } from "./helpers.ts";

test("local object store: put, get, list, delete; keys cannot leave the folder", async () => {
  const o = new LocalObjectStore(tmp());
  await o.put("games/a/builds/v1/index.html", Buffer.from("<h1>hi</h1>"));
  await o.put("games/a/builds/v1/index.pck", Buffer.from([1, 2, 3]));
  await o.put("games/b/x", Buffer.from("b"));
  assert.equal((await o.get("games/a/builds/v1/index.html"))?.toString(), "<h1>hi</h1>");
  assert.equal(await o.get("games/a/missing"), undefined);
  assert.deepEqual(await o.list("games/a/"), ["games/a/builds/v1/index.html", "games/a/builds/v1/index.pck"]);
  await o.delete("games/b/x");
  assert.deepEqual(await o.list("games/b/"), []);
  for (const k of ["../x", "/etc/passwd", "a/../../x", "a//b", "", "a\\b", "a\0b"]) {
    await assert.rejects(() => o.put(k, Buffer.from("x")), /bad object key/, k);
    await assert.rejects(() => o.get(k), /bad object key/, k);
  }
});

test("SigV4 matches AWS's published GET Object example", () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html (Example: GET Object)
  const h = signV4({
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    headers: { range: "bytes=0-9" },
    payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1",
    amzDate: "20130524T000000Z",
  });
  assert.equal(
    h.authorization,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
});

/** A tiny S3 stand-in that checks every request's signature with the same secret. */
async function fakeR2(secret: string) {
  const objects = new Map<string, Buffer>();
  const seen: string[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url!, "http://x");
    const query = Object.fromEntries(url.searchParams);
    const headers: Record<string, string> = {};
    const auth = String(req.headers.authorization ?? "");
    const signed = /SignedHeaders=([^,]+)/.exec(auth)?.[1].split(";") ?? [];
    for (const n of signed) if (n !== "host" && n !== "x-amz-date" && n !== "x-amz-content-sha256") headers[n] = String(req.headers[n]);
    const want = signV4({
      method: req.method!,
      host: String(req.headers.host),
      path: url.pathname,
      query,
      headers,
      payloadHash: String(req.headers["x-amz-content-sha256"]),
      accessKeyId: "key-id",
      secretAccessKey: secret,
      region: "auto",
      amzDate: String(req.headers["x-amz-date"]),
    });
    seen.push(`${req.method} ${url.pathname}`);
    if (want.authorization !== auth) return void res.writeHead(403).end("SignatureDoesNotMatch");
    const key = decodeURIComponent(url.pathname.replace(/^\/bucket-1\/?/, ""));
    if (req.method === "PUT") {
      objects.set(key, body);
      return void res.writeHead(200).end();
    }
    if (req.method === "GET" && query["list-type"] === "2") {
      const keys = [...objects.keys()].filter((k) => k.startsWith(query.prefix ?? "")).sort();
      // Two pages, to exercise the continuation token.
      const start = query["continuation-token"] ? Number(query["continuation-token"]) : 0;
      const page = keys.slice(start, start + 2);
      const more = start + 2 < keys.length;
      const xml = `<ListBucketResult>${page.map((k) => `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key></Contents>`).join("")}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ""}</ListBucketResult>`;
      return void res.writeHead(200, { "content-type": "application/xml" }).end(xml);
    }
    if (req.method === "GET") {
      const b = objects.get(key);
      return void (b ? res.writeHead(200).end(b) : res.writeHead(404).end());
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      return void res.writeHead(204).end();
    }
    res.writeHead(400).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, objects, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("R2 adapter: signed put, get, paged list and delete against an S3 stand-in; a wrong secret is refused", async () => {
  const fake = await fakeR2("right-secret");
  try {
    const r2 = new R2ObjectStore({ endpoint: fake.url, bucket: "bucket-1", accessKeyId: "key-id", secretAccessKey: "right-secret" });
    await r2.put("games/a/builds/v1/index.html", Buffer.from("hello"));
    await r2.put("games/a/builds/v1/my file+1.txt", Buffer.from("spaces"));
    await r2.put("games/a/builds/v1/index.pck", Buffer.from([0, 255]));
    assert.equal((await r2.get("games/a/builds/v1/index.html"))?.toString(), "hello");
    assert.equal((await r2.get("games/a/builds/v1/my file+1.txt"))?.toString(), "spaces");
    assert.equal(await r2.get("games/a/nope"), undefined);
    assert.deepEqual(await r2.list("games/a/"), ["games/a/builds/v1/index.html", "games/a/builds/v1/index.pck", "games/a/builds/v1/my file+1.txt"]);
    await r2.delete("games/a/builds/v1/index.pck");
    assert.equal((await r2.list("games/a/")).length, 2);
    const bad = new R2ObjectStore({ endpoint: fake.url, bucket: "bucket-1", accessKeyId: "key-id", secretAccessKey: "wrong" });
    await assert.rejects(() => bad.put("games/x", Buffer.from("x")), /403/);
  } finally {
    await fake.close();
  }
});

test("objectStoreFromEnv: local without keys (nothing blocks), R2 only with every key", () => {
  const dir = tmp();
  assert.match(objectStoreFromEnv({}, dir).describe, /^local /);
  assert.match(objectStoreFromEnv({ R2_ACCESS_KEY_ID: "a", R2_BUCKET: "b-1" }, dir).describe, /^local /);
  const r2 = objectStoreFromEnv({ R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "bp-builds", R2_ACCOUNT_ID: "abc123" }, dir);
  assert.equal(r2.describe, "r2 bp-builds");
});

test("web builds are stored per version and read back (local and R2)", async () => {
  const fake = await fakeR2("s");
  try {
    for (const objects of [undefined, new R2ObjectStore({ endpoint: fake.url, bucket: "bucket-1", accessKeyId: "key-id", secretAccessKey: "s" })]) {
      const base = newStore();
      const store = objects ? new GameStore({ root: base.root, objects }) : base.store;
      store.create("built", { fromKit: tinyKit() });
      store.tag("built", "v1");
      const web = tmp();
      write(web, "index.html", "<canvas></canvas>");
      write(web, "index.pck", Buffer.from([7, 7, 7]));
      write(web, "sub/a.js", "x");
      assert.equal(await store.saveBuild("built", "v1", web), 3);
      assert.deepEqual(await store.buildFiles("built", "v1"), ["index.html", "index.pck", "sub/a.js"]);
      assert.deepEqual([...((await store.buildFile("built", "v1", "index.pck")) ?? [])], [7, 7, 7]);
      assert.deepEqual(await store.buildFiles("built", "v2"), [], "no build for a version that was never built");
      await assert.rejects(() => store.buildFile("built", "v1", "../../x"), /bad path/);
      await assert.rejects(() => store.saveBuild("built", "../v1", web), /bad version/);
    }
  } finally {
    await fake.close();
  }
  void join;
});
