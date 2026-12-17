/**
 * T-41: the route inventory (src/limits.ts ROUTES, docs/ops/routes.md) is
 * complete. Every HTTP route in the server code needs an entry; the doc must
 * match the generator; every party room message type is listed.
 * Adding a route: add it to ROUTES, then `npm run routes` in server/app.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ClientMessage } from "@buildparty/protocol";
import { classify, findRoute, pathRegex, ROUTES, WS_MESSAGES } from "../src/limits.ts";
import { ROUTES_DOC, routesMarkdown } from "../src/routes-doc.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
/** Param names do not matter when matching code to inventory. */
const norm = (p: string) => p.replace(/:[^/]+/g, ":").toLowerCase();

/** Where each router is mounted (files not listed mount at the root). */
const MOUNTS: Record<string, string> = {
  "server/auth/src/router.ts": "/auth",
  "server/safety/src/safety.ts": "/safety",
};
/** `use` paths that only mount a router or a body parser (their routes are listed one by one). */
const PREFIX_ONLY = new Set(["server/app/src/server.ts /auth", "server/app/src/server.ts /safety", "server/gallery/src/routes.ts /api/gallery"]);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "tests") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

interface Found {
  file: string;
  line: number;
  method: string;
  path: string;
  regex: boolean;
}

/** Every `x.get("/...")`, `x.post(["/a", "/b"])`, `x.use("/...")` and `x.get(/^\/.../)` in server code. */
export function scanRoutes(): Found[] {
  const found: Found[] = [];
  const files = sources(join(REPO, "server")).filter((f) => /\/src\//.test(f));
  const call = /\.(get|post|put|patch|delete|all|use)\(\s*(\[[^\]]*\]|"\/[^"]*"|'\/[^']*'|`\/[^`]*`|\/\^\\\/[^\n]*?\/,)/g;
  for (const abs of files) {
    const file = relative(REPO, abs);
    const text = readFileSync(abs, "utf8");
    for (const m of text.matchAll(call)) {
      const method = m[1]!.toUpperCase();
      const arg = m[2]!;
      const line = text.slice(0, m.index).split("\n").length;
      if (arg.startsWith("/^")) {
        // A regex route: its literal prefix, e.g. /^\/gallery-files\/(...)/ -> /gallery-files/
        const prefix = arg.slice(2).split("(")[0]!.replace(/\\\//g, "/");
        found.push({ file, line, method, path: prefix, regex: true });
        continue;
      }
      // A template literal's ${...} parts are path parameters.
      const paths = (arg.startsWith("[") ? [...arg.matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]!) : [arg.slice(1, -1)]).map((p) => p.replace(/\$\{[^}]*\}/g, ":param"));
      for (const p of paths) if (p.startsWith("/")) found.push({ file, line, method, path: p, regex: false });
    }
  }
  return found;
}

test("every HTTP route in the server code has an inventory entry", () => {
  const found = scanRoutes();
  assert.ok(found.length > 60, `scanner found ${found.length} routes (expected the whole server)`);
  const missing: string[] = [];
  for (const f of found) {
    const full = ((MOUNTS[f.file] ?? "") + f.path).replace(/\/$/, "") || "/";
    const where = `${f.file}:${f.line} ${f.method} ${f.path}`;
    if (f.method === "USE") {
      if (PREFIX_ONLY.has(`${f.file} ${f.path}`)) continue;
      // A prefix mount (static files): needs an entry for the prefix itself or everything under it.
      if (!ROUTES.some((r) => r.path === full || r.path === `${full}/*`)) missing.push(where);
      continue;
    }
    if (f.regex) {
      if (!ROUTES.some((r) => r.method === f.method && r.path.startsWith(full))) missing.push(where);
      continue;
    }
    if (!ROUTES.some((r) => r.method === f.method && norm(r.path) === norm(full))) missing.push(where);
  }
  assert.deepEqual(missing, [], `routes without an entry in server/app/src/limits.ts ROUTES (then run npm run routes):\n${missing.join("\n")}`);
});

test("routes are defined only in forms the scanner reads (no router.route() chains)", () => {
  const offenders: string[] = [];
  for (const abs of sources(join(REPO, "server")).filter((f) => /\/src\//.test(f))) {
    const text = readFileSync(abs, "utf8");
    for (const m of text.matchAll(/\.route\(\s*["'`]\//g)) offenders.push(`${relative(REPO, abs)}:${text.slice(0, m.index).split("\n").length}`);
  }
  assert.deepEqual(offenders, [], "write each method as app.get(\"/path\") etc. so the inventory test sees it");
});

test("every inventory entry is a real route (no stale entries)", () => {
  const found = scanRoutes().map((f) => ((MOUNTS[f.file] ?? "") + f.path).replace(/\/$/, "") || "/");
  const builtIn = new Set(["/matchmake/:method/:roomName", "/__healthcheck", "/*"]);
  const stale = ROUTES.filter((r) => !builtIn.has(r.path) && !found.some((p) => r.path === p || r.path === `${p}/*` || (r.path.endsWith("/*") && r.path.startsWith(p))));
  assert.deepEqual(stale.map((r) => `${r.method} ${r.path}`), []);
});

test("each entry's path classifies to its own entry (order in ROUTES does not shadow it)", () => {
  for (const r of ROUTES) {
    const sample = r.path.replace(/:[^/]+/g, "x1").replace(/\/\*$/, "/a/b.js");
    assert.ok(pathRegex(r.path).test(sample), `${r.path} matches ${sample}`);
    const hit = findRoute(r.method === "USE" ? "GET" : r.method, sample);
    assert.equal(hit, r, `${r.method} ${sample} should classify as ${r.path}, got ${hit?.path}`);
  }
  assert.equal(classify("GET", "/no/such/route.js"), "static");
  assert.equal(classify("POST", "/no/such/route"), "write");
  assert.equal(classify("HEAD", "/parties/p1"), "read");
});

test("docs/ops/routes.md is generated from the inventory and up to date", () => {
  assert.equal(readFileSync(ROUTES_DOC, "utf8"), routesMarkdown(), "stale: run `npm run routes` in server/app");
});

test("every party room message type is in the inventory", () => {
  const types = ClientMessage.options.map((o) => o.shape.type.value as string).sort();
  assert.deepEqual(Object.keys(WS_MESSAGES).sort(), types);
});
