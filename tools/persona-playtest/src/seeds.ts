// Calibration seeds: three known UX bugs injected into the browser context, so
// the real product code is never changed (brief item 6). The personas must
// find at least 2 of the 3. Each seed also says which findings count as
// "found it", so calibration is scored by code, not by eye.
import type { BrowserContext } from "playwright";
import type { Finding, Scenario, SeedId } from "./schema.ts";
import { pageScript } from "./see.ts";

export interface Seed {
  id: SeedId;
  what: string;
  apply(ctx: BrowserContext, s: Scenario): Promise<void>;
  /**
   * A finding counts as "found it" when its kind is listed, the persona's own
   * words (title and quote, never the generated repro) hit the pattern, and
   * it sits where the bug is.
   */
  matches: { kinds: Finding["kind"][]; text: RegExp; where: (f: Finding, at: SeedPlaces) => boolean };
}

export interface SeedPlaces {
  start_screen: string;
  join_screen: string;
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

/** Makes the primary button see-through (opacity 0) as soon as it renders. */
function hidePrimary(label: string) {
  const want = label.toLowerCase();
  const hide = () => {
    for (const el of Array.from(document.querySelectorAll("button,a,[role=button]"))) {
      const h = el as HTMLElement;
      if ((h.innerText || "").trim().toLowerCase() === want && h.style.opacity !== "0") h.style.opacity = "0";
    }
  };
  new MutationObserver(hide).observe(document, { childList: true, subtree: true, characterData: true });
  document.addEventListener("DOMContentLoaded", hide);
}

export const SEEDS: Record<SeedId, Seed> = {
  "hidden-primary-button": {
    id: "hidden-primary-button",
    what: "The primary button is rendered but invisible (opacity 0).",
    async apply(ctx, s) {
      await ctx.addInitScript({ content: pageScript(hidePrimary, s.seed_targets.primary_button) });
    },
    // On the screen the persona starts from, saying it can't find the way in.
    matches: {
      kinds: ["missing", "dead_end", "confusion"],
      text: /button|start|can'?t find|don'?t see|nothing (to|i can) (tap|click)|no way (in|forward|to start)/i,
      where: (f, at) => pathOf(f.url) === at.start_screen,
    },
  },
  "silent-wait": {
    id: "silent-wait",
    what: "One request hangs for a long time with nothing on screen saying so.",
    async apply(ctx, s) {
      const t = s.seed_targets;
      await ctx.route(t.slow_route, async (route) => {
        if (route.request().method() !== t.slow_method) return route.fallback();
        await new Promise((r) => setTimeout(r, t.slow_ms));
        await route.fallback().catch(() => undefined);
      });
    },
    // A wait finding, anywhere before the join screen (the held request is the party start).
    matches: {
      kinds: ["slow_wait", "confusion", "dead_end"],
      text: /\bwait|nothing('s| is)? happen|no (visible )?change|frozen|loading|slow|took \d+ s/i,
      where: (f, at) => (f.kind === "slow_wait" || /\bwait|took \d+ s|nothing('s| is)? happen/i.test(f.title)) && !pathOf(f.url).startsWith(at.join_screen),
    },
  },
  "broken-invite": {
    id: "broken-invite",
    what: "Invite links lead nowhere (the invite lookup answers 404).",
    async apply(ctx, s) {
      await ctx.route(s.seed_targets.invite_route, (route) =>
        route.request().resourceType() === "document"
          ? route.fallback()
          : route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }),
      );
    },
    // On the join screen a friend lands on from the invite link.
    matches: {
      kinds: ["dead_end", "missing", "confusion", "error"],
      text: /invite|link|join|expired|doesn'?t work|not found|broken|can'?t get in|stuck|nothing/i,
      where: (f, at) => pathOf(f.url).startsWith(at.join_screen),
    },
  },
};

export const DEFAULT_PLACES: SeedPlaces = { start_screen: "/", join_screen: "/join/" };

export function seedFound(seed: Seed, findings: Finding[], at: SeedPlaces = DEFAULT_PLACES): boolean {
  return findings.some((f) => seed.matches.kinds.includes(f.kind) && seed.matches.text.test(`${f.title} ${f.quote}`) && seed.matches.where(f, at));
}

/** The findings that count for this seed (for the calibration table). */
export function seedEvidence(seed: Seed, findings: Finding[], at: SeedPlaces = DEFAULT_PLACES): Finding[] {
  return findings.filter((f) => seedFound(seed, [f], at));
}
