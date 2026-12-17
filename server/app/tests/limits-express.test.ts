/**
 * T-41: the guard is never looser than the route Express actually runs.
 * Every inventory route is registered on a real Express (mounted as
 * server.ts mounts them), then thousands of spellings of each path go to it
 * as raw request lines: case, trailing and doubled slashes, query and
 * fragment, absolute form, `;`, backslashes, `./`, `../`, `%2e`, dot params.
 * For each request Express answers, the guard's class (per-client and
 * per-account rate) and body cap must be at least as strict as the route
 * that ran. A new parsing quirk fails here instead of in review.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import express from "express";
import { RequestGuard, ROUTES, type RouteClass } from "../src/limits.ts";

const AUTH = "server/auth/src/router.ts";
const SAFETY = "server/safety/src/safety.ts";
let srv: http.Server;
let port = 0;

before(async () => {
  const app = express();
  const auth = express.Router();
  const safety = express.Router();
  // The route index goes in a header (HEAD answers have no body).
  const h = (i: number) => (_q: express.Request, res: express.Response) => void res.set("x-route", String(i)).end();
  const conv = (p: string) => p.replace(/\/\*$/, "/*rest");
  ROUTES.forEach((r, i) => {
    if (r.file === "@colyseus/core" || r.path === "/*") return;
    const m = r.method.toLowerCase() as "get" | "post" | "put" | "patch" | "delete";
    if (r.file === AUTH) return void auth[m](r.path.slice("/auth".length), h(i));
    if (r.file === SAFETY) return void safety[m](r.path.slice("/safety".length), h(i));
    if (r.path === "/worlds/:slug/*") return void app.use("/worlds/:slug", h(i));
    if (r.path === "/play") return void app.get(["/play", "/play/"], h(i));
    if (r.path === "/play/*") return void app.use("/play", h(i));
    app[m](conv(r.path), h(i));
  });
  app.use("/auth", auth);
  app.use("/safety", safety);
  const spa = ROUTES.findIndex((r) => r.path === "/*");
  app.use((q, res, next) => (q.method === "GET" || q.method === "HEAD" ? void res.set("x-route", String(spa)).end() : next()));
  app.use((_q, res) => void res.status(404).end("none"));
  srv = http.createServer(app);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  port = (srv.address() as net.AddressInfo).port;
});

after(() => {
  srv?.closeAllConnections();
  srv?.close();
});

/** One raw request; the index of the route Express ran, or -1. */
function ran(method: string, target: string): Promise<number> {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    let d = "";
    s.on("data", (b) => (d += b));
    s.on("error", () => resolve(-1));
    s.on("close", () => {
      const m = /\r\nx-route: (\d+)\r\n/i.exec(d);
      resolve(d.split(" ")[1] === "200" && m ? Number(m[1]) : -1);
    });
    s.write(`${method} ${target} HTTP/1.1\r\nHost: h\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  });
}

function variants(p: string): string[] {
  const segs = p.split("/").slice(1);
  const bs = (x: string) => x.replace(/\//g, "\\");
  const out = new Set<string>([p, p.toUpperCase(), p + "/", p + "//", p + "?a=1", p + "#f", p + "?#", "http://h" + p, "HTTP://H:1" + p, "foo://h" + p, "http:" + p, "//" + p.slice(1), p.replace(/\//g, "//"), p + ";x", bs(p), bs(p) + "#f", p.slice(1)]);
  for (let i = 0; i <= segs.length; i++) {
    const a = segs.slice(0, i).join("/");
    const b = segs.slice(i).join("/");
    for (const ins of ["./", "x/../", "%2e/", "x/%2e%2e/", "x/.%2E/"]) out.add("/" + a + (a ? "/" : "") + ins + b);
  }
  segs.forEach((_s, i) => {
    for (const rep of ["..", ".", "%2e%2e", "%2E", "..;", "x%2f.."]) {
      const t = [...segs];
      t[i] = rep;
      const q = "/" + t.join("/");
      for (const v of [q, q + "#f", bs(q) + "#f", q + "\\#f", "/" + t.join("\\") + "#f", "http://h" + q]) out.add(v);
    }
    const b = "/" + segs.slice(0, i).join("/") + (i ? "\\" : "") + segs.slice(i).join("/");
    out.add(b + "#");
    out.add(b);
  });
  return [...out];
}

test("for every spelling Express routes, the guard's class and body cap are at least as strict as the route that runs", async () => {
  const g = new RequestGuard({ clientAddress: () => "192.0.2.1" });
  const rate = (c: RouteClass) => [g.limits[c].perMinute, g.limits[c].perAccount?.perMinute ?? Infinity] as const;
  const looser: string[] = [];
  const seen = new Set<string>();
  let routed = 0;
  for (const r of ROUTES) {
    if (r.file === "@colyseus/core") continue;
    const inst = r.path.replace(/:[a-zA-Z]+/g, "p").replace(/\/\*$/, "/x");
    for (const v of variants(inst)) {
      for (const method of r.method === "GET" ? ["GET", "HEAD"] : [r.method]) {
        const key = `${method} ${v}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const idx = await ran(method, v);
        if (idx < 0) continue;
        routed++;
        const run = ROUTES[idx]!;
        const c = g.classOf({ method, url: v, headers: {} } as never);
        const [rp, ra] = rate(run.class);
        const [gp, ga] = rate(c.cls);
        const cap = run.bodyBytes ?? g.limits[run.class].bodyBytes;
        if (gp > rp || ga > ra || c.cap > cap) looser.push(`${method} ${JSON.stringify(v)}: Express ran ${run.path} (${run.class}), guard ${c.cls} cap ${c.cap}/${cap}`);
      }
    }
  }
  assert.ok(routed > 2000, `Express routed ${routed} spellings`);
  assert.deepEqual(looser, []);
});
