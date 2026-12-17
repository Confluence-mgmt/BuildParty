// Carries out one persona action with real input (mouse, keyboard, the fake
// mic), and only on something the persona was shown. A ref that is not in the
// current list, or a link that was never on screen, is refused, logged and
// told back to the model: the persona can't reach into the page.
import type { Page } from "playwright";
import type { Action, Element, Observation } from "./schema.ts";

export interface GroupChat {
  post(from: string, text: string): void;
  /** Messages from everyone but `me`. */
  inbox(me: string): Array<{ from: string; text: string; t: number }>;
}

export interface ActResult {
  ok: boolean;
  error?: string;
  did: string;
}

const URL_RE = /https?:\/\/[^\s"'<>)]+/g;

export function describe(action: Action, els: Element[]): string {
  const el = "ref" in action ? els.find((e) => e.ref === action.ref) : undefined;
  const what = el ? `${el.role} "${el.name}"` : "ref" in action ? `ref ${action.ref}` : "";
  switch (action.type) {
    case "click":
      return `click ${what}`;
    case "type":
      return `type "${action.text}" into ${what}${action.submit ? " and press Enter" : ""}`;
    case "speak":
      return `hold ${what} and say "${action.text}"`;
    case "press":
      return `press ${action.key}`;
    case "scroll":
      return `scroll ${action.direction}`;
    case "back":
      return "go back";
    case "wait":
      return `wait ${action.seconds} s`;
    case "share":
      return `send to the group chat: "${action.text}"`;
    case "open_link":
      return `open the link ${action.url} from the group chat`;
    case "done":
      return action.outcome === "success" ? "stop: got what I came for" : "stop: give up";
  }
}

type Handle = NonNullable<Awaited<ReturnType<Page["$"]>>>;

async function refHandle(page: Page, obs: Observation, ref: number): Promise<{ el: Handle } | { error: string }> {
  if (!obs.elements.some((e) => e.ref === ref)) return { error: `ref ${ref} is not on screen right now; pick one from the list` };
  const handle = await page.evaluateHandle((i) => ((window as unknown as { __ppRefs?: Node[] }).__ppRefs?.[i] ?? null) as Node | null, ref);
  const el = handle.asElement() as Handle | null;
  if (!el) return { error: `ref ${ref} is gone (the page changed); look again` };
  return { el };
}

/** Everything the persona could have seen or copied: text, field values, link targets, clipboard. */
async function seenStrings(page: Page, obs: Observation): Promise<string> {
  const hrefs = (await page
    .evaluate(() =>
      ((window as unknown as { __ppRefs?: HTMLAnchorElement[] }).__ppRefs ?? []).map((e) => (e as HTMLAnchorElement).href ?? "").filter(Boolean),
    )
    .catch(() => [])) as string[];
  let clip = "";
  try {
    clip = await page.evaluate(() => navigator.clipboard.readText());
  } catch {
    clip = "";
  }
  return [obs.fullText, obs.url, ...obs.elements.map((e) => `${e.name} ${e.value ?? ""}`), ...hrefs, clip].join("\n");
}

export async function act(page: Page, obs: Observation, action: Action, me: string, chat: GroupChat): Promise<ActResult> {
  const did = describe(action, obs.elements);
  const fail = (error: string): ActResult => ({ ok: false, error, did });
  try {
    switch (action.type) {
      case "click": {
        const h = await refHandle(page, obs, action.ref);
        if ("error" in h) return fail(h.error);
        await h.el.click({ timeout: 5000 });
        return { ok: true, did };
      }
      case "type": {
        const h = await refHandle(page, obs, action.ref);
        if ("error" in h) return fail(h.error);
        await h.el.click({ timeout: 5000 });
        await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
        await page.keyboard.type(action.text, { delay: 15 });
        if (action.submit) await page.keyboard.press("Enter");
        return { ok: true, did };
      }
      case "speak": {
        const h = await refHandle(page, obs, action.ref);
        if ("error" in h) return fail(h.error);
        await page.evaluate((t) => (window as unknown as { __ppSay?: (t: string) => void }).__ppSay?.(t), action.text);
        const box = await h.el.boundingBox();
        if (!box) return fail(`ref ${action.ref} has no size`);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(900);
        await page.mouse.up();
        return { ok: true, did };
      }
      case "press":
        await page.keyboard.press(action.key);
        return { ok: true, did };
      case "scroll":
        await page.mouse.wheel(0, action.direction === "down" ? 500 : -500);
        return { ok: true, did };
      case "back":
        await page.goBack({ timeout: 10_000 }).catch(() => undefined);
        return { ok: true, did };
      case "wait":
        // The driver does the waiting so it can watch the screen meanwhile.
        return { ok: true, did };
      case "share": {
        const seen = await seenStrings(page, obs);
        const urls = action.text.match(URL_RE) ?? [];
        const unseen = urls.filter((u) => !seen.includes(u.replace(/[.,!?]+$/, "")));
        if (unseen.length) return fail(`you never saw ${unseen.join(", ")} on screen; share only what the app showed you`);
        chat.post(me, action.text);
        return { ok: true, did };
      }
      case "open_link": {
        // The exact link a friend posted, not a shorter piece of it.
        const posted = chat.inbox(me).some((m) => (m.text.match(URL_RE) ?? []).some((u) => u.replace(/[.,!?]+$/, "") === action.url));
        if (!posted) return fail(`nobody sent you ${action.url}; open only links from the group chat`);
        await page.goto(action.url, { timeout: 30_000 });
        return { ok: true, did };
      }
      case "done":
        return { ok: true, did };
    }
  } catch (e) {
    return fail(`that didn't work: ${(e as Error).message.split("\n")[0]}`);
  }
}

export function makeChat(start = Date.now()): GroupChat & { all(): Array<{ from: string; text: string; t: number }> } {
  const log: Array<{ from: string; text: string; t: number }> = [];
  return {
    post(from, text) {
      log.push({ from, text, t: (Date.now() - start) / 1000 });
    },
    inbox(me) {
      return log.filter((m) => m.from !== me);
    },
    all() {
      return [...log];
    },
  };
}

export function firstUrl(text: string): string | undefined {
  return text.match(URL_RE)?.[0]?.replace(/[.,!?]+$/, "");
}
