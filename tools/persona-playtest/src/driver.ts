// Runs a scenario: one Playwright browser context per actor, all at once,
// each driven by its persona model from what is on screen. Watches for waits
// with no feedback, dead ends, content-level breaks and page errors, and
// records every step with a screenshot. Output is a Transcript (schema.ts).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { act, makeChat, type GroupChat } from "./act.ts";
import { PERSONA_DIR } from "./config.ts";
import type { PersonaModel, Turn } from "./model.ts";
import { fakeMicrophone, formatElements, observe, pageScript } from "./see.ts";
import { SEEDS } from "./seeds.ts";
import type { Action, Actor, ActorResult, Device, Note, Persona, Scenario, SeedId, Step, Transcript, Usage } from "./schema.ts";

export interface RunOptions {
  /** Origin of the stack under test, e.g. http://localhost:2567. */
  target: string;
  outDir: string;
  personas: Map<string, Persona>;
  /** One model per actor (`as`), or one for everyone. */
  model: PersonaModel | ((actor: Actor, persona: Persona) => PersonaModel);
  mode: "dry" | "live";
  seeds?: SeedId[];
  browser?: Browser;
  /** Steps a screen may stay the same, with actions that do nothing, before it counts as a dead end. */
  deadEndSteps?: number;
  /** ms to wait after an action for the screen to change. */
  settleMs?: number;
  now?: () => Date;
  log?: (line: string) => void;
  /** Paid usage is added here as it happens (so a broken run still reports its cost). */
  meter?: Usage;
}

const ACTIONS_THAT_EXPECT_A_RESPONSE = new Set<Action["type"]>(["click", "type", "speak", "press", "open_link"]);

export function contextOptions(device: Device): BrowserContextOptions {
  if (device === "phone") return { ...devices["Pixel 7"] };
  if (device === "tablet") return { ...devices["iPad (gen 7)"], defaultBrowserType: undefined } as BrowserContextOptions;
  return { viewport: { width: 1366, height: 820 } };
}

export function loadContentWords(level: string): RegExp | undefined {
  const all = JSON.parse(readFileSync(join(PERSONA_DIR, "content-levels.json"), "utf8")) as Record<string, string[] | string>;
  const words = all[level];
  if (!Array.isArray(words) || !words.length) return undefined;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return new RegExp(`\\b(${esc.join("|")})\\b`, "gi");
}

/** Words on screen above the level, ignoring anything the persona typed itself. */
export function contentHits(text: string, words: RegExp | undefined, typed: string[]): string[] {
  if (!words) return [];
  let rest = text;
  for (const t of typed) if (t) rest = rest.split(t).join(" ");
  return [...new Set((rest.match(words) ?? []).map((w) => w.toLowerCase()))];
}

interface Shared {
  t0: number;
  chat: GroupChat & { all(): Array<{ from: string; text: string; t: number }> };
  usage: Usage;
  stop: { reason?: string };
  steps: Step[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function glance(page: Page): Promise<{ signature: string; busy: boolean } | undefined> {
  try {
    const o = await observe(page, { screenshot: false });
    return { signature: o.signature, busy: o.busy };
  } catch {
    return undefined; // mid-navigation
  }
}

async function runActor(browser: Browser, s: Scenario, actor: Actor, persona: Persona, model: PersonaModel, o: RunOptions, sh: Shared): Promise<ActorResult> {
  const device = actor.device ?? persona.device;
  const ctx = await browser.newContext({ ...contextOptions(device), locale: "en-US" });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(o.target).origin }).catch(() => undefined);
  await ctx.addInitScript({ content: pageScript(fakeMicrophone) });
  for (const id of o.seeds ?? []) await SEEDS[id].apply(ctx, s);
  const page = await ctx.newPage();
  const pending: Note[] = [];
  page.on("pageerror", (e) => pending.push({ kind: "error", text: `The page threw an error: ${e.message.slice(0, 200)}`, auto: true }));
  const shots = join(o.outDir, "shots");
  mkdirSync(shots, { recursive: true });
  const words = loadContentWords(s.content_level);
  const typed: string[] = [];
  const history: string[] = [];
  const log = o.log ?? (() => undefined);
  const elapsed = () => (Date.now() - sh.t0) / 1000;
  const started_t = elapsed();
  const result = (outcome: ActorResult["outcome"], steps: number, scores?: ActorResult["scores"]): ActorResult => ({
    as: actor.as, persona: persona.id, name: actor.name, device, outcome, steps, scores, started_t, ended_t: elapsed(),
  });

  try {
    if (actor.start === "invite") {
      while (!sh.chat.inbox(actor.as).some((m) => /https?:\/\//.test(m.text))) {
        if (sh.stop.reason || elapsed() > s.max_minutes * 60) return result("never_started", 0);
        await sleep(250);
      }
      if (actor.join_delay_s) await sleep(actor.join_delay_s * 1000);
    } else {
      await page.goto(new URL(s.start_path, o.target).toString(), { timeout: 60_000 });
    }

    let lastSig = "";
    let lastChange = Date.now();
    /** The last action that should make the screen react, until a real answer (not just a loading sign) shows. */
    let awaiting: { did: string; at: number; sawBusy: boolean; answeredAt?: number } | undefined;
    let lastError: string | undefined;
    let flaggedWait = false;
    let stuckSteps = 0;
    let flaggedDeadEnd = "";
    const flaggedWords = new Set<string>();
    let scores: ActorResult["scores"];

    for (let n = 1; n <= s.max_steps; n++) {
      if (sh.stop.reason) return result("out_of_time", n - 1, scores);
      if (elapsed() > s.max_minutes * 60) return result("out_of_time", n - 1, scores);
      const obs = await observe(page);
      const notes: Note[] = pending.splice(0);
      if (obs.signature !== lastSig) {
        lastSig = obs.signature;
        lastChange = Date.now();
        stuckSteps = 0;
        if (awaiting && !obs.busy && !awaiting.answeredAt) awaiting.answeredAt = Date.now();
      }
      if (awaiting && obs.busy) awaiting.sawBusy = true;
      const unchangedFor = (Date.now() - lastChange) / 1000;

      // Automatic findings: content level first, then silent waits and dead ends.
      const hits = contentHits(obs.fullText, words, typed).filter((w) => !flaggedWords.has(w));
      if (hits.length) {
        hits.forEach((w) => flaggedWords.add(w));
        notes.push({ kind: "content_violation", text: `Above the "${s.content_level}" level on screen: ${hits.join(", ")}.`, auto: true });
      }
      if (awaiting) {
        const waited = ((awaiting.answeredAt ?? Date.now()) - awaiting.at) / 1000;
        if (waited >= s.wait_threshold_s && !flaggedWait) {
          flaggedWait = true;
          const took = awaiting.answeredAt ? `It took ${Math.round(waited)} s to respond to "${awaiting.did}"` : `Waited ${Math.round(waited)} s after "${awaiting.did}"`;
          notes.push({
            kind: "slow_wait",
            text: awaiting.sawBusy ? `${took}, with only a loading sign on screen.` : `${took}, with no visible change and nothing saying it was working.`,
            auto: true,
          });
        }
        if (awaiting.answeredAt) awaiting = undefined;
      }
      if (stuckSteps >= (o.deadEndSteps ?? 4) && flaggedDeadEnd !== obs.signature) {
        flaggedDeadEnd = obs.signature;
        notes.push({ kind: "dead_end", text: `${stuckSteps} actions in a row changed nothing on this screen.`, auto: true });
      }

      const shot = `shots/${actor.as}-${String(n).padStart(3, "0")}.jpg`;
      writeFileSync(join(o.outDir, shot), obs.screenshot);
      const turn: Turn = {
        persona, actor: { as: actor.as, name: actor.name, brief: actor.brief, device }, step: n,
        url: obs.url, title: obs.title, elements: obs.elements, elementsText: formatElements(obs.elements), aria: obs.aria,
        text: obs.text, busy: obs.busy, moreBelow: obs.moreBelow, screenshot: obs.screenshot, unchangedFor,
        history: history.slice(-12), lastError, chat: sh.chat.inbox(actor.as).map(({ from, text }) => ({ from, text })),
        contentLevel: s.content_level, stepsLeft: s.max_steps - n,
      };
      const { decision, usage } = await model.next(turn);
      if (usage) {
        for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "cost_usd"] as const) sh.usage[k] += usage[k] ?? 0;
        if (o.mode === "live" && sh.usage.cost_usd >= s.cost_cap_usd) sh.stop.reason = `cost cap $${s.cost_cap_usd} reached`;
      }
      if (decision.scores) scores = decision.scores;
      const res = await act(page, obs, decision.action, actor.as, sh.chat);
      if (decision.action.type === "type" || decision.action.type === "speak") typed.push(decision.action.text);
      lastError = res.ok ? undefined : res.error;
      // Tapping the same thing again while still waiting doesn't restart the clock.
      if (res.ok && ACTIONS_THAT_EXPECT_A_RESPONSE.has(decision.action.type) && awaiting?.did !== res.did) {
        awaiting = { did: res.did, at: Date.now(), sawBusy: false };
        flaggedWait = false;
      }
      history.push(`${n}. ${res.did}${res.ok ? "" : ` -> refused: ${res.error}`}`);
      log(`[persona ${actor.as} +${Math.round(elapsed())} s] ${res.did}${res.ok ? "" : ` (refused: ${res.error})`}`);

      // Let the screen react; a wait action watches the screen for its full length.
      const waitMs = decision.action.type === "wait" ? decision.action.seconds * 1000 : res.ok ? (o.settleMs ?? 1500) : 0;
      let before = obs.signature;
      let changed = false;
      for (const end = Date.now() + waitMs; Date.now() < end; ) {
        await sleep(200);
        const now = await glance(page);
        if (!now || now.signature === before) continue;
        changed = true;
        before = now.signature;
        if (awaiting && !awaiting.answeredAt) {
          if (now.busy) awaiting.sawBusy = true;
          else awaiting.answeredAt = Date.now();
        }
        // A plain action stops at the first change; a wait stops once the app has answered.
        if (decision.action.type !== "wait" || !awaiting || awaiting.answeredAt) break;
      }
      if (!changed && res.ok && decision.action.type !== "wait" && decision.action.type !== "share") stuckSteps++;

      sh.steps.push({
        actor: actor.as, n, t: elapsed(), url: obs.url, screenshot: shot, thought: decision.thought, action: decision.action,
        did: res.did, ok: res.ok, error: res.error, notes: [...notes, ...decision.notes], unchanged_s: Math.round(unchangedFor),
      });
      if (decision.action.type === "done") return result(decision.action.outcome, n, scores);
    }
    return result("out_of_steps", s.max_steps, scores);
  } catch (e) {
    log(`[persona ${actor.as}] error: ${(e as Error).message}`);
    sh.steps.push({
      actor: actor.as, n: 0, t: elapsed(), url: page.url(), screenshot: "", thought: "", action: { type: "done", outcome: "gave_up" },
      did: "the run broke", ok: false, error: (e as Error).message.split("\n")[0], notes: [{ kind: "error", text: `The run broke: ${(e as Error).message.split("\n")[0]}`, auto: true }], unchanged_s: 0,
    });
    return result("error", 0);
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export async function runScenario(s: Scenario, o: RunOptions): Promise<Transcript> {
  mkdirSync(o.outDir, { recursive: true });
  const browser = o.browser ?? (await chromium.launch());
  const sh: Shared = {
    t0: Date.now(),
    chat: makeChat(),
    usage: o.meter ?? { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cost_usd: 0 },
    stop: {},
    steps: [],
  };
  try {
    const actors = await Promise.all(
      s.actors.map((a) => {
        const persona = o.personas.get(a.persona)!;
        const model = typeof o.model === "function" ? o.model(a, persona) : o.model;
        return runActor(browser, s, a, persona, model, o, sh);
      }),
    );
    const now = (o.now ?? (() => new Date()))();
    return {
      version: 1,
      scenario: s.id,
      title: s.title,
      date: now.toISOString(),
      mode: o.mode,
      target: o.target,
      content_level: s.content_level,
      seeds: o.seeds ?? [],
      seed_targets: { start_screen: s.seed_targets.start_screen, join_screen: s.seed_targets.join_screen },
      duration_s: Math.round((Date.now() - sh.t0) / 1000),
      usage: sh.usage,
      actors,
      steps: sh.steps.sort((a, b) => a.t - b.t),
      chat: sh.chat.all(),
    };
  } finally {
    if (!o.browser) await browser.close();
  }
}
