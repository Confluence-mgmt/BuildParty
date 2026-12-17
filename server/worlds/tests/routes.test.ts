import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { makeSave } from "../src/save.ts";
import { worldsRouter, type WorldLauncher } from "../src/routes.ts";
import { PNG, tempStore } from "./helpers.ts";

const auth = {
  isHost: (p: string, t: string) => p === "p1" && t === "host-1",
  isMember: (p: string, t: string) => (p === "p1" && t === "member-1") || (p === "p2" && t === "member-2"),
};

async function serve(launcher?: WorldLauncher) {
  const t = tempStore();
  const app = express();
  app.use(worldsRouter({ store: t.store, auth, launcher }));
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (method: string, path: string, token?: string, body?: unknown, type = "application/json") =>
    fetch(base + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": type } : {}) },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
  return {
    ...t,
    call,
    async close() {
      await new Promise((r) => server.close(r));
      t.done();
    },
  };
}

test("list worlds: members of the party only", async () => {
  const s = await serve();
  try {
    const w = s.store.world("p1", "mp-smoke");
    s.store.addSave(w.id, makeSave({ counter: 1 }, { gameVersion: "v1" }));
    assert.equal((await s.call("GET", "/parties/p1/worlds")).status, 401);
    assert.equal((await s.call("GET", "/parties/p1/worlds", "member-2")).status, 403);
    for (const tok of ["member-1", "host-1"]) {
      const res = await s.call("GET", "/parties/p1/worlds", tok);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { worlds: { gameSlug: string; latest: { gameVersion: string } }[] };
      assert.equal(body.worlds[0].gameSlug, "mp-smoke");
      assert.equal(body.worlds[0].latest.gameVersion, "v1");
    }
    // Another party cannot see or touch this world by id.
    s.store.world("p2", "x");
    assert.equal((await s.call("GET", `/parties/p2/worlds/${w.id}/saves`, "member-2")).status, 404);
  } finally {
    await s.close();
  }
});

test("saves list and host-only restore (restarts a running world)", async () => {
  const restarts: boolean[] = [];
  const s = await serve(async (_w, o) => {
    restarts.push(o.restart);
    return { status: "starting" };
  });
  try {
    const w = s.store.world("p1", "mp-smoke");
    const old = s.store.addSave(w.id, makeSave({ counter: 1 }))!;
    s.store.addSave(w.id, makeSave({ counter: 2 }));
    const list = (await (await s.call("GET", `/parties/p1/worlds/${w.id}/saves`, "member-1")).json()) as { saves: { saveId: string }[]; canRestore: boolean };
    assert.equal(list.saves.length, 2);
    assert.equal(list.canRestore, false);
    assert.equal((await s.call("POST", `/parties/p1/worlds/${w.id}/restore`, "member-1", { saveId: old.id })).status, 403);
    assert.equal((await s.call("POST", `/parties/p1/worlds/${w.id}/restore`, "host-1", { saveId: "nope" })).status, 400);
    assert.equal((await s.call("POST", `/parties/p1/worlds/${w.id}/restore`, "host-1", { saveId: "s_0000000000000000" })).status, 404);
    const res = await s.call("POST", `/parties/p1/worlds/${w.id}/restore`, "host-1", { saveId: old.id });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { save: { restoredFrom: string }; restarted: boolean };
    assert.equal(body.save.restoredFrom, old.id);
    assert.equal(body.restarted, true);
    assert.deepEqual(restarts, [true]);
    assert.equal(s.store.saves(w.id)[0].restoredFrom, old.id);
  } finally {
    await s.close();
  }
});

test("continue: 503 without game servers, launcher result with them", async () => {
  const off = await serve();
  try {
    const w = off.store.world("p1", "mp-smoke");
    assert.equal((await off.call("POST", `/parties/p1/worlds/${w.id}/continue`, "member-1")).status, 503);
  } finally {
    await off.close();
  }
  const on = await serve(async (w) => ({ url: `/play/p1`, status: `starting ${w.gameSlug}` }));
  try {
    const w = on.store.world("p1", "mp-smoke");
    const res = await on.call("POST", `/parties/p1/worlds/${w.id}/continue`, "member-1");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { worldId: w.id, gameSlug: "mp-smoke", url: "/play/p1", status: "starting mp-smoke" });
  } finally {
    await on.close();
  }
});

test("thumbnail: upload a PNG, read it back; junk refused", async () => {
  const s = await serve();
  try {
    const w = s.store.world("p1", "mp-smoke");
    assert.equal((await s.call("GET", `/parties/p1/worlds/${w.id}/thumbnail.png`, "member-1")).status, 404);
    assert.equal((await s.call("PUT", `/parties/p1/worlds/${w.id}/thumbnail`, "member-1", Buffer.from("nope, not a png file at all"), "image/png")).status, 400);
    assert.equal((await s.call("PUT", `/parties/p1/worlds/${w.id}/thumbnail`, "member-1", PNG, "image/png")).status, 204);
    const res = await s.call("GET", `/parties/p1/worlds/${w.id}/thumbnail.png`, "member-1");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
    assert.equal((await s.call("GET", `/parties/p1/worlds/${w.id}/thumbnail.png`, "member-2")).status, 403);
  } finally {
    await s.close();
  }
});
