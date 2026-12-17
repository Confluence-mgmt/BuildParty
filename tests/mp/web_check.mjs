#!/usr/bin/env node
// T-18 web check: two browser pages join one headless mp-smoke server and
// both see 2 players.
//
// Usage: node tests/mp/web_check.mjs WEB_DIR GAME_DIR OUT_DIR
//   WEB_DIR   the game's Web export (scripts/ci/export-web.sh games/mp-smoke)
//   GAME_DIR  the game folder (the server runs from it, headless)
//   OUT_DIR   screenshots (desktop.png, phone.png) and server.log
// Needs $GODOT (scripts/ci/install-godot.sh) and Playwright's Chromium.
//
// Page 1 is a desktop window, page 2 a phone (Pixel 7). Each opens
// index.html?server=ws://127.0.0.1:<port>&token=<token>; the game publishes
// what it sees as window.bpState every 0.25 s (games/mp-smoke/main.gd).
// Page 1 also bumps the counter once and both pages must see 1.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, openSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { chromium, devices } from 'playwright';

const [webDir, gameDir, outDir] = process.argv.slice(2).map((p) => p && resolve(p));
if (!webDir || !gameDir || !outDir) {
  console.error('usage: web_check.mjs WEB_DIR GAME_DIR OUT_DIR');
  process.exit(2);
}
if (!process.env.GODOT) {
  console.error('FAIL: set GODOT to the Godot binary (scripts/ci/install-godot.sh)');
  process.exit(2);
}
const timeout = Number(process.env.BP_BROWSER_TIMEOUT_MS || 90000);
mkdirSync(outDir, { recursive: true });

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml',
};

function freePort() {
  return new Promise((ok, fail) => {
    const s = netServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

function serveStatic(root, port) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

async function waitForPort(port, proc, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (proc.exitCode !== null) throw new Error(`server exited early with ${proc.exitCode}`);
    const up = await new Promise((ok) => {
      fetch(`http://127.0.0.1:${port}/`).then(() => ok(true), (e) => ok(!/ECONNREFUSED/.test(String(e.cause?.code || e))));
    });
    if (up) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not listen on ${port}`);
}

const token = randomBytes(12).toString('hex');
const wsPort = await freePort();
const httpPort = await freePort();
const log = openSync(join(outDir, 'server.log'), 'w');
const server = spawn(process.env.GODOT, [
  '--headless', '--path', gameDir, '--', '--server', `--port=${wsPort}`, `--token=${token}`,
], { stdio: ['ignore', log, log], env: { ...process.env, XDG_DATA_HOME: join(outDir, 'userdata') } });
const http = await serveStatic(webDir, httpPort);
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

let ok = true;
try {
  await waitForPort(wsPort, server, 30000);
  const url = `http://127.0.0.1:${httpPort}/index.html?server=${encodeURIComponent(`ws://127.0.0.1:${wsPort}`)}&token=${token}`;
  const pages = [];
  for (const [label, options] of [['desktop', { viewport: { width: 1280, height: 720 } }], ['phone', { ...devices['Pixel 7'] }]]) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
      console.log(`  [${label}] ${m.type()}: ${m.text()}`);
    });
    await page.goto(url, { waitUntil: 'load', timeout });
    pages.push({ label, page, errors });
  }
  const sees = (w) => {
    const s = window.bpState;
    return s && s.connected && s.mode === 'client' && s.players === w.players && s.counter >= w.counter;
  };
  for (const { label, page } of pages) {
    await page.waitForFunction(sees, { players: 2, counter: 0 }, { timeout });
    console.log(`${label}: sees 2 players`);
  }
  // Page 1 bumps the counter (the game's Bump button = Space); both see it.
  await pages[0].page.locator('canvas').click({ position: { x: 640, y: 500 } });
  await pages[0].page.keyboard.press('Space');
  for (const { label, page } of pages) {
    await page.waitForFunction(sees, { players: 2, counter: 1 }, { timeout: 10000 });
    const state = await page.evaluate(() => window.bpState);
    console.log(`${label}: ${JSON.stringify(state)}`);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(outDir, `${label}.png`) });
  }
  for (const { label, errors } of pages) {
    const fatal = errors.filter((e) => !/favicon/i.test(e));
    if (fatal.length) {
      ok = false;
      console.error(`FAIL: ${label} page errors:\n  ${fatal.join('\n  ')}`);
    }
  }
} catch (err) {
  ok = false;
  console.error(`FAIL: ${err.message}`);
} finally {
  await browser.close();
  http.close();
  server.kill();
}
if (ok) console.log(`PASS: web check, 2 browsers on one server see 2 players and the same counter -> ${outDir}`);
process.exit(ok ? 0 : 1);
