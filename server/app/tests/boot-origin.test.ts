/**
 * T-27b on the real entry point: production without PUBLIC_URL stops at boot
 * with a clear error (instead of starting and answering every POST behind a
 * TLS proxy with 403); with PUBLIC_URL and TRUSTED_PROXY it starts and a
 * proxied HTTPS POST passes the accounts origin check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePort, tmpDb, until } from "./helpers.ts";

const appDir = fileURLToPath(new URL("..", import.meta.url));

function boot(env: Record<string, string | undefined>) {
  const clean = { ...process.env };
  delete clean.PUBLIC_URL;
  delete clean.TRUSTED_PROXY;
  delete clean.AUTH_INSECURE_COOKIES;
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: appDir,
    env: { ...clean, HOST: "127.0.0.1", DATABASE_PATH: tmpDb(), BUILDPARTY_MODELS: "none", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const state = { out: "", code: undefined as number | null | undefined };
  child.stdout!.on("data", (d) => (state.out += d));
  child.stderr!.on("data", (d) => (state.out += d));
  child.once("exit", (c) => (state.code = c));
  return { child, state };
}

test("NODE_ENV=production without PUBLIC_URL fails at boot with a clear error", async () => {
  const port = await freePort();
  const { state } = boot({ NODE_ENV: "production", PORT: String(port) });
  await until(() => state.code !== undefined, `process exit (output: ${state.out})`, 20000);
  assert.notEqual(state.code, 0);
  assert.match(state.out, /PUBLIC_URL is required in production/);
  assert.doesNotMatch(state.out, /party server on/);
});

test("NODE_ENV=production with PUBLIC_URL and TRUSTED_PROXY boots; a proxied HTTPS POST passes the origin check", async () => {
  const port = await freePort();
  const { child, state } = boot({ NODE_ENV: "production", PORT: String(port), PUBLIC_URL: "https://party.example.com", TRUSTED_PROXY: "loopback" });
  try {
    await until(() => state.out.includes("party server on") || state.code !== undefined, `server start (output: ${state.out})`, 20000);
    assert.match(state.out, /party server on/);
    const r = await fetch(`http://127.0.0.1:${port}/auth/passkey/register/options`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://party.example.com",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "party.example.com",
      },
      body: JSON.stringify({ displayName: "Pia" }),
    });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal((await r.json()).options.rp.id, "party.example.com");
  } finally {
    child.kill("SIGTERM");
    await new Promise((res) => (state.code !== undefined ? res(null) : child.once("exit", res)));
  }
});

test("NODE_ENV=production with a plain-http PUBLIC_URL off localhost fails at boot; AUTH_INSECURE_COOKIES=1 lets it start", async () => {
  const refused = boot({ NODE_ENV: "production", PORT: String(await freePort()), PUBLIC_URL: "http://party.example.com" });
  await until(() => refused.state.code !== undefined, `process exit (output: ${refused.state.out})`, 20000);
  assert.notEqual(refused.state.code, 0);
  assert.match(refused.state.out, /PUBLIC_URL must be https:\/\/ in production/);

  const optedOut = boot({ NODE_ENV: "production", PORT: String(await freePort()), PUBLIC_URL: "http://party.example.com", AUTH_INSECURE_COOKIES: "1" });
  try {
    await until(() => optedOut.state.out.includes("party server on") || optedOut.state.code !== undefined, `server start (output: ${optedOut.state.out})`, 20000);
    assert.match(optedOut.state.out, /party server on/);
  } finally {
    optedOut.child.kill("SIGTERM");
    await new Promise((res) => (optedOut.state.code !== undefined ? res(null) : optedOut.child.once("exit", res)));
  }
});
