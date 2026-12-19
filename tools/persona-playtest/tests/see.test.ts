// Acceptance 1: the persona sees only what a person could see.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, type Browser } from "playwright";
import { formatElements, observe } from "../src/see.ts";
import { startFixture, type Fixture } from "./fixtures/server.ts";

let browser: Browser;
let fx: Fixture;
before(async () => {
  fx = await startFixture();
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  await fx.close();
});

test("only visible, reachable controls are listed, with no test ids", async () => {
  const page = await browser.newPage();
  await page.goto(fx.url);
  const obs = await observe(page);
  const names = obs.elements.map((e) => e.name);
  assert.ok(names.includes("Start a party"), names.join(", "));
  assert.ok(names.includes("Browse games"));
  for (const hidden of ["Secret admin", "Ghost button", "Aria hidden button", "Zero size", "Covered button", "Open my lobby", "Your name"]) {
    assert.ok(!names.some((n) => n.includes(hidden)), `${hidden} must not be listed`);
  }
  const everything = JSON.stringify(obs.elements) + obs.aria + obs.text + formatElements(obs.elements);
  assert.ok(!/tid-|data-testid|#start|\bid=/.test(everything), "no test ids or selectors reach the model");
  assert.ok(obs.screenshot.length > 1000, "a screenshot is taken");
  await page.close();
});

test("refs are numbered in order and the sheet's controls appear once it opens", async () => {
  const page = await browser.newPage();
  await page.goto(fx.url);
  await page.getByRole("button", { name: "Start a party" }).click();
  const obs = await observe(page);
  assert.deepEqual(obs.elements.map((e) => e.ref), obs.elements.map((_, i) => i));
  const box = obs.elements.find((e) => e.role === "textbox");
  assert.equal(box?.name, "Your name");
  assert.ok(obs.elements.some((e) => e.name === "Open my lobby"));
  assert.match(formatElements(obs.elements), /\[\d+\] textbox "Your name"/);
  await page.close();
});

test("the signature changes when the screen changes and not otherwise", async () => {
  const page = await browser.newPage();
  await page.goto(fx.url);
  const a = await observe(page, { screenshot: false });
  const b = await observe(page, { screenshot: false });
  assert.equal(a.signature, b.signature);
  await page.getByRole("button", { name: "Start a party" }).click();
  const c = await observe(page, { screenshot: false });
  assert.notEqual(a.signature, c.signature);
  await page.close();
});
