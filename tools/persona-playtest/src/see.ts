// What the persona sees: a screenshot, the accessibility tree, the visible
// text, and a numbered list of the interactive elements a person could
// actually see and reach right now (browser-use's "highlight index" idea).
//
// "Visible" means: in the viewport, at least 2 x 2 px, not display:none or
// visibility:hidden, combined opacity of at least 0.1, not inside aria-hidden
// or inert, and not covered by another element at its centre. The list never
// includes test ids, CSS selectors or anything else a real user can't see.
import { createHash } from "node:crypto";
import type { Page } from "playwright";
import type { Element, Observation } from "./schema.ts";

const INTERACTIVE = [
  "a[href]", "button", "input:not([type=hidden])", "textarea", "select", "summary",
  "[role=button]", "[role=link]", "[role=checkbox]", "[role=radio]", "[role=switch]", "[role=tab]",
  "[role=menuitem]", "[role=option]", "[role=textbox]", "[contenteditable=true]", "[contenteditable='']",
  "canvas", "iframe",
].join(",");

/** Runs in the page. Keeps refs in a page-side array, never in the DOM. */
function collect(selector: string) {
  const w = window as unknown as { __ppRefs?: unknown[] };
  const refs: globalThis.Element[] = [];
  const out: Array<Record<string, unknown>> = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const opacityOf = (el: globalThis.Element): number => {
    let o = 1;
    for (let e: globalThis.Element | null = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity || "1");
    return o;
  };
  const nameOf = (el: HTMLElement): string => {
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      if (t) return t;
    }
    const input = el as HTMLInputElement;
    if (input.labels && input.labels.length) return Array.from(input.labels).map((l) => l.innerText).join(" ");
    const text = (el.innerText ?? el.textContent ?? "").trim();
    if (text) return text;
    return el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") ||
      (el.tagName === "CANVAS" ? "game view" : el.tagName === "IFRAME" ? (el.getAttribute("title") || "embedded view") : "");
  };
  const roleOf = (el: HTMLElement): string => {
    const r = el.getAttribute("role");
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === "a") return "link";
    if (t === "select") return "combobox";
    if (t === "textarea") return "textbox";
    if (t === "canvas" || t === "iframe") return "game";
    if (t === "input") {
      const type = (el as HTMLInputElement).type;
      if (type === "checkbox" || type === "radio") return type;
      if (type === "button" || type === "submit") return "button";
      return "textbox";
    }
    return t;
  };
  for (const node of Array.from(document.querySelectorAll(selector))) {
    const el = node as HTMLElement;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    if (opacityOf(el) < 0.1) continue;
    if (el.closest("[aria-hidden=true],[inert]")) continue;
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const hit = document.elementFromPoint(cx, cy);
    const label = (el as HTMLInputElement).labels?.[0];
    if (hit && hit !== el && !el.contains(hit) && !(label && label.contains(hit))) continue;
    // Skip a control nested in another listed one (a span[role=button] in a button).
    if (refs.some((p) => p.contains(el) && p.tagName !== "IFRAME")) continue;
    const name = nameOf(el).replace(/\s+/g, " ").trim().slice(0, 80);
    const entry: Record<string, unknown> = { ref: refs.length, role: roleOf(el), name };
    const input = el as HTMLInputElement;
    if ((el.tagName === "INPUT" || el.tagName === "TEXTAREA") && input.type !== "checkbox" && input.type !== "radio" && input.value) {
      entry.value = input.value.slice(0, 80);
    }
    if (el.tagName === "SELECT") entry.value = (el as HTMLSelectElement).selectedOptions[0]?.text ?? "";
    if (input.type === "checkbox" || input.type === "radio") entry.checked = input.checked;
    if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") entry.disabled = true;
    refs.push(el);
    out.push(entry);
  }
  w.__ppRefs = refs;
  const text = (document.body?.innerText ?? "").replace(/\n{3,}/g, "\n\n").trim();
  // Busy = a real progress element, or loading words in a status or live region
  // (ordinary page text that says "building" doesn't count).
  const live = Array.from(document.querySelectorAll("[role=status],[aria-live]:not([aria-live=off])")).map((e) => (e as HTMLElement).innerText).join("\n");
  const busy = !!document.querySelector("[aria-busy=true],progress,[role=progressbar],.spinner,[data-loading=true]") ||
    /\b(loading|working on it|building|please wait|connecting|exporting|saving)\b|\u2026/i.test(live);
  const moreBelow = document.documentElement.scrollHeight - (window.scrollY + vh) > 40;
  return { elements: out, text, busy, moreBelow };
}

/**
 * A page-side function as a script string. tsx (esbuild keepNames) wraps
 * functions in a `__name` helper that doesn't exist in the page, so it is
 * defined as a no-op around the call.
 */
export function pageScript<A>(fn: (arg: A) => unknown, arg?: A): string {
  return `(() => { const __name = (f) => f; return (${fn.toString()})(${JSON.stringify(arg ?? null)}); })()`;
}

/**
 * T-97: a screenshot once the page has drawn a frame. Chromium answers "Unable to capture
 * screenshot" when asked before a new page's first frame exists (seen on busy CI runners on the
 * first step of a fresh context, 130 ms in). Two animation frames mean one was composited; the
 * wait is capped so a page that never draws still fails, now with what it was doing.
 */
async function shoot(page: Page): Promise<Buffer> {
  await page
    .evaluate(() => Promise.race([new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))), new Promise<void>((r) => setTimeout(r, 5000))]))
    .catch(() => undefined);
  try {
    return await page.screenshot({ type: "jpeg", quality: 60 });
  } catch (e) {
    const state = await page.evaluate(() => ({ ready: document.readyState, visible: document.visibilityState, w: innerWidth, h: innerHeight })).catch((x: Error) => x.message);
    throw new Error(`${(e as Error).message} (url ${page.url()}, page ${JSON.stringify(state)})`);
  }
}

export async function observe(page: Page, opts: { screenshot?: boolean } = {}): Promise<Observation> {
  const got = (await page.evaluate(pageScript(collect, INTERACTIVE))) as { elements: Element[]; text: string; busy: boolean; moreBelow: boolean };
  let aria = "";
  try {
    aria = await page.locator("body").ariaSnapshot({ timeout: 3000 });
  } catch {
    aria = "(accessibility tree not available)";
  }
  // The model gets the top and the newest (bottom) text; checks get all of it.
  const text = got.text.length <= 3000 ? got.text : `${got.text.slice(0, 1000)}\n…\n${got.text.slice(-2000)}`;
  const signature = createHash("sha1")
    .update(page.url())
    .update(got.text)
    .update(JSON.stringify(got.elements.map((e) => [e.role, e.name, e.value, e.disabled, e.checked])))
    .digest("hex");
  const screenshot = opts.screenshot === false ? Buffer.alloc(0) : await shoot(page);
  return {
    url: page.url(),
    title: await page.title(),
    elements: got.elements,
    aria: aria.slice(0, 4000),
    text,
    fullText: got.text,
    busy: got.busy,
    moreBelow: got.moreBelow,
    signature,
    screenshot,
  };
}

/** The numbered list the model reads, e.g. `[3] button "Start a party"`. */
export function formatElements(els: Element[]): string {
  if (!els.length) return "(nothing you can click or type into is visible)";
  return els
    .map((e) => {
      const bits = [`[${e.ref}] ${e.role} "${e.name}"`];
      if (e.value !== undefined) bits.push(`value="${e.value}"`);
      if (e.checked !== undefined) bits.push(e.checked ? "checked" : "unchecked");
      if (e.disabled) bits.push("(disabled)");
      return bits.join(" ");
    })
    .join("\n");
}

/** Installed in every context: a stand-in microphone for push-to-talk. The
 * driver queues the words; the page's SpeechRecognition hears them. */
export function fakeMicrophone() {
  const w = window as unknown as Record<string, unknown>;
  const queue: string[] = [];
  w.__ppSay = (t: string) => queue.push(t);
  class FakeRecognition extends EventTarget {
    continuous = false;
    interimResults = false;
    lang = "en-US";
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    onstart: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    start() {
      this.onstart?.();
      setTimeout(() => {
        const said = queue.shift();
        if (said) {
          const result = Object.assign([{ transcript: said, confidence: 0.95 }], { isFinal: true });
          const ev = Object.assign(new Event("result"), { results: [result], resultIndex: 0 });
          this.onresult?.(ev);
          this.dispatchEvent(ev);
        }
        this.onend?.();
        this.dispatchEvent(new Event("end"));
      }, 300);
    }
    stop() {}
    abort() {}
  }
  w.SpeechRecognition = FakeRecognition;
  w.webkitSpeechRecognition = FakeRecognition;
}
