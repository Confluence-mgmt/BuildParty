/**
 * T-26 review round 1: a web client on the restart path moves to the
 * party's new web build. Reload._web_restart_js (games/_shared/reload) builds
 * the JavaScript the page runs; this evaluates that exact text (taken from
 * the GDScript source) against fake page addresses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const src = readFileSync(join(import.meta.dirname, "../../../games/_shared/reload/reload.gd"), "utf8");
const body = src.slice(src.indexOf("static func _web_restart_js"), src.indexOf("func _restart_client"));
// The GDScript concatenates double-quoted pieces, then formats %s with JSON.stringify(old) and (new).
const template = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!).join("");

function run(href: string, oldBase: string, newBase: string): { replaced?: string; reloaded: boolean } {
  const out: { replaced?: string; reloaded: boolean } = { reloaded: false };
  const window = { location: { href, replace: (u: string) => (out.replaced = u), reload: () => (out.reloaded = true) } };
  const js = template.replace("%s", JSON.stringify(oldBase)).replace("%s", JSON.stringify(newBase));
  new Function("window", "URL", js)(window, URL);
  return out;
}

test("a party web build moves from the old base to the new one, keeping its query", () => {
  const r = run("https://bp.example/party-worlds/p_a/" + "a".repeat(32) + "/v1/index.html?server=wss%3A%2F%2Fx&token=t&base=v1", "v1", "v2");
  assert.equal(r.reloaded, false);
  const u = new URL(r.replaced!);
  assert.equal(u.pathname, `/party-worlds/p_a/${"a".repeat(32)}/v2/index.html`);
  assert.equal(u.searchParams.get("base"), "v2");
  assert.equal(u.searchParams.get("token"), "t");
  assert.equal(u.searchParams.get("server"), "wss://x");
});

test("any other page (the image's build, a mismatched base) just reloads", () => {
  assert.deepEqual(run("https://bp.example/worlds/jumpy/index.html?server=x", "v1", "v2"), { reloaded: true });
  assert.deepEqual(run("https://bp.example/party-worlds/p_a/k/v1/index.html?base=v0", "v1", "v2"), { reloaded: true });
  assert.deepEqual(run("https://bp.example/party-worlds/p_a/k/v1/index.html?base=v1", "", "v2"), { reloaded: true });
});

test("odd base names stay data (quoted), not code", () => {
  const evil = `v1');window.location.reload=null;('`;
  const r = run(`https://bp.example/party-worlds/p_a/k/${encodeURIComponent(evil)}/index.html?base=${encodeURIComponent(evil)}`, evil, "v2");
  assert.match(r.replaced!, /\/v2\/index\.html\?base=v2$/);
});

test("T-26d: the settings in the fragment (#base=) move to the new base too, and stay in the fragment", () => {
  const r = run("https://bp.example/party-worlds/p_a/" + "a".repeat(32) + "/v1/index.html#server=wss%3A%2F%2Fx%3Fticket%3Dbpt1.x&token=t&base=v1", "v1", "v2");
  assert.equal(r.reloaded, false);
  const u = new URL(r.replaced!);
  assert.equal(u.pathname, `/party-worlds/p_a/${"a".repeat(32)}/v2/index.html`);
  assert.equal(u.search, "", "nothing moves into the query (the server would see it)");
  const h = new URLSearchParams(u.hash.slice(1));
  assert.equal(h.get("base"), "v2");
  assert.equal(h.get("token"), "t");
  assert.equal(h.get("server"), "wss://x?ticket=bpt1.x");
  // A fragment whose base is another one just reloads.
  assert.deepEqual(run("https://bp.example/party-worlds/p_a/k/v1/index.html#base=v0", "v1", "v2"), { reloaded: true });
});
