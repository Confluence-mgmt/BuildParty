// Fallback server for the image until the party server (server/app, T-10)
// exists. Serves GET /health and the web build (WEB_DIR) with an SPA fallback.
// No dependencies: plain node:http. Not used once server/app is in the image.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";

const port = Number(process.env.PORT ?? 2567);
const host = process.env.HOST ?? "0.0.0.0";
const webDir = resolve(process.env.WEB_DIR ?? "app/web");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
};

function fileAt(urlPath) {
  let rel;
  try {
    rel = normalize(decodeURIComponent(urlPath)).replace(/^([/\\])+/, "");
  } catch {
    return null;
  }
  const full = resolve(webDir, rel);
  if (full !== webDir && !full.startsWith(webDir + sep)) return null;
  try {
    const st = statSync(full);
    if (st.isFile()) return full;
    if (st.isDirectory()) {
      const index = join(full, "index.html");
      if (statSync(index).isFile()) return index;
    }
  } catch {
    // not found
  }
  return null;
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, server: "fallback" }));
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "no party server in this image yet (T-10)" }));
    return;
  }
  // Real files first; extension-less paths fall back to index.html (SPA routes).
  let file = fileAt(url.pathname);
  if (!file && !extname(url.pathname)) file = fileAt("/index.html");
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream" };
  if (req.method === "HEAD") {
    res.writeHead(200, headers);
    res.end();
    return;
  }
  // Headers go out only once the file opened, so a read error is a 500.
  const stream = createReadStream(file);
  stream.on("open", () => {
    res.writeHead(200, headers);
    stream.pipe(res);
  });
  res.on("close", () => stream.destroy());
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end();
  });
});

server.listen(port, host, () => {
  console.log(`fallback server on http://${host}:${port} serving ${webDir}`);
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
