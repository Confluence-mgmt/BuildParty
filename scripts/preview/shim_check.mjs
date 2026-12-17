#!/usr/bin/env node
// Prove bp-gzip-shim.js returns the original bytes of a gzipped (or split)
// file: fetch(BASE/<game>/<file>) through the shim and compare SHA-256.
//
// Usage: node shim_check.mjs BASE_URL game file sha256 [--browser]
//
// Default: runs the shim in Node (global fetch, Request, Blob,
// DecompressionStream), so CI needs no browser. --browser: loads the game page
// in headless Chromium (Playwright from the environment or $PLAYWRIGHT_DIR)
// and fetches from inside the page, where Godot does.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [base, game, file, want, mode] = process.argv.slice(2);
if (!base || !game || !file || !want) {
  console.error('usage: shim_check.mjs BASE_URL game file sha256 [--browser]');
  process.exit(2);
}
const dir = `${base.replace(/\/$/, '')}/${game}/`;

async function inNode() {
  const shim = await (await fetch(dir + 'bp-gzip-shim.js')).text();
  globalThis.window = globalThis;
  new Function(shim)();
  const out = {};
  for (const [label, input] of [
    ['string', dir + file],
    ['query', dir + file + '?v=1'],
    ['Request', new Request(dir + file)],
    ['URL', new URL(dir + file)],
  ]) {
    const res = await window.fetch(input);
    if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
    out[label] = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
  }
  return out;
}

async function inBrowser() {
  let pw;
  try {
    pw = await import('playwright');
  } catch {
    pw = createRequire(join(process.env.PLAYWRIGHT_DIR || process.cwd(), 'noop.js'))('playwright');
  }
  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(dir + 'index.html');
    const hex = await page.evaluate(async (f) => {
      const res = await fetch(f);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await crypto.subtle.digest('SHA-256', await res.arrayBuffer());
      return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }, file);
    return { chromium: hex };
  } finally {
    await browser.close();
  }
}

const got = mode === '--browser' ? await inBrowser() : await inNode();
const bad = Object.entries(got).filter(([, h]) => h !== want);
for (const [k, h] of Object.entries(got)) console.log(`${k}: ${h === want ? 'OK' : `MISMATCH ${h}`}`);
process.exit(bad.length ? 1 : 0);
