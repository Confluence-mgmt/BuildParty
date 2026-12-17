#!/usr/bin/env node
// Open each game of a preview site in headless Chromium and prove Godot starts.
//
// Usage: node browser_check.mjs BASE_URL OUT_DIR game [game...]
//
// Passes when, for every game, Godot's loading overlay (#status) is removed
// within the timeout with no page errors; a Godot error notice
// (#status-notice) fails it. Saves OUT_DIR/<game>.png and also loads the
// game with a phone viewport (OUT_DIR/<game>-phone.png).
// Playwright comes from the environment, or from $PLAYWRIGHT_DIR/node_modules.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    const base = process.env.PLAYWRIGHT_DIR || process.cwd();
    return createRequire(join(base, 'noop.js'))('playwright');
  }
}

const [base, outDir, ...games] = process.argv.slice(2);
if (!base || !outDir || games.length === 0) {
  console.error('usage: browser_check.mjs BASE_URL OUT_DIR game [game...]');
  process.exit(2);
}
const timeout = Number(process.env.BP_BROWSER_TIMEOUT_MS || 60000);
mkdirSync(outDir, { recursive: true });

const { chromium, devices } = await loadPlaywright();
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

async function check(game, label, contextOptions) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    console.log(`  [${label}] ${m.type()}: ${m.text()}`);
  });
  const url = `${base.replace(/\/$/, '')}/${game}/`;
  const shot = join(outDir, `${label}.png`);
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout });
    if (!res || res.status() !== 200) throw new Error(`HTTP ${res ? res.status() : 'no response'} for ${url}`);
    await page.waitForSelector('canvas', { timeout });
    // Godot's shell removes #status from the page once the engine has started
    // (setStatusMode('hidden')); on failure it shows #status-notice instead and
    // keeps the overlay. Wait for removal, not "hidden": Playwright counts a
    // zero-size element as hidden.
    await Promise.race([
      page.waitForSelector('#status', { state: 'detached', timeout }),
      page.waitForSelector('#status-notice', { state: 'visible', timeout }).then(async (el) => {
        throw new Error(`Godot error notice: ${(await el.textContent()).trim()}`);
      }),
    ]);
    await page.waitForTimeout(2000); // let a few frames render
    await page.screenshot({ path: shot });
    const fatal = errors.filter((e) => !/favicon/i.test(e));
    if (fatal.length) throw new Error(`errors on the page:\n    ${fatal.join('\n    ')}`);
    console.log(`PASS: ${label} started at ${url} -> ${shot}`);
    return true;
  } catch (err) {
    await page.screenshot({ path: shot }).catch(() => {});
    console.error(`FAIL: ${label} at ${url}: ${err.message}`);
    return false;
  } finally {
    await context.close();
  }
}

let ok = true;
for (const game of games) {
  ok = (await check(game, game, { viewport: { width: 1280, height: 720 } })) && ok;
  ok = (await check(game, `${game}-phone`, { ...devices['Pixel 7'] })) && ok;
}
await browser.close();
process.exit(ok ? 0 : 1);
