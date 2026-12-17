import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { noHorizontalScroll, PHONE } from "./helpers";

// T-50 voice buddies on a phone: hold the mic, see the live transcript and the
// mic-on indicator, release to send it to the buddy, hear the reply in the
// buddy's voice, barge in, mute. The browser's recognizer is replaced by a
// scripted one (CI has no speech service); the mic itself is Chromium's fake
// media stream, so the page really opens a microphone. speechSynthesis is
// recorded, not played.
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";
const VIDEO = join(OUT, "T-50-video");

test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});

declare global {
  interface Window {
    __voice: {
      say(text: string, final?: boolean): void;
      micOpened: number;
      micError: string;
      recognizing: boolean;
      spoken: { text: string; voice: string | null; pitch: number; rate: number }[];
      cancels: number;
      finishSpeech(): void;
    };
  }
}

/** Runs in the page before the app: scripted SpeechRecognition plus a recording speechSynthesis. */
function installVoiceFakes() {
  type Handler = ((e: unknown) => void) | null;
  const state = {
    current: null as null | { onresult: Handler; onend: (() => void) | null },
    micOpened: 0,
    micError: "",
    recognizing: false,
    spoken: [] as { text: string; voice: string | null; pitch: number; rate: number }[],
    cancels: 0,
    queue: [] as { onend: (() => void) | null }[],
  };
  class ScriptedRecognition {
    lang = "";
    continuous = false;
    interimResults = false;
    onresult: Handler = null;
    onerror: Handler = null;
    onend: (() => void) | null = null;
    onspeechstart: (() => void) | null = null;
    private stream?: MediaStream;
    start() {
      state.current = this;
      state.recognizing = true;
      // A real recognizer opens the mic; so does this one (Chromium's fake device).
      void navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((s) => {
          this.stream = s;
          state.micOpened++;
        })
        .catch((e: Error) => {
          state.micError = String(e?.name ?? e);
        });
    }
    stop() {
      state.recognizing = false;
      this.stream?.getTracks().forEach((t) => t.stop());
      setTimeout(() => this.onend?.(), 50);
    }
    abort() {
      this.stop();
    }
  }
  const voices = [
    { name: "Ava", lang: "en-US", voiceURI: "Ava", localService: true, default: true },
    { name: "Ben", lang: "en-GB", voiceURI: "Ben", localService: true, default: false },
    { name: "Cora", lang: "en-US", voiceURI: "Cora", localService: true, default: false },
  ];
  const synth = {
    get speaking() {
      return state.queue.length > 0;
    },
    pending: false,
    paused: false,
    getVoices: () => voices,
    speak(u: SpeechSynthesisUtterance) {
      state.spoken.push({ text: u.text, voice: u.voice?.name ?? null, pitch: u.pitch, rate: u.rate });
      state.queue.push(u as unknown as { onend: (() => void) | null });
    },
    cancel() {
      state.cancels++;
      state.queue = [];
    },
    pause() {},
    resume() {},
    addEventListener() {},
    removeEventListener() {},
  };
  // Current Chromium ships the unprefixed SpeechRecognition too: replace both.
  Object.defineProperty(window, "SpeechRecognition", { value: ScriptedRecognition, configurable: true });
  Object.defineProperty(window, "webkitSpeechRecognition", { value: ScriptedRecognition, configurable: true });
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  // The real utterance only takes real voices; the recorded one takes the fakes above.
  class RecordedUtterance {
    voice: { name: string } | null = null;
    lang = "";
    pitch = 1;
    rate = 1;
    volume = 1;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public text: string) {}
  }
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: RecordedUtterance, configurable: true });
  window.__voice = {
    say(text: string, final = false) {
      const result = Object.assign([{ transcript: text }], { isFinal: final });
      state.current?.onresult?.({ resultIndex: 0, results: [result] });
    },
    get micOpened() {
      return state.micOpened;
    },
    get micError() {
      return state.micError;
    },
    get recognizing() {
      return state.recognizing;
    },
    get spoken() {
      return state.spoken;
    },
    get cancels() {
      return state.cancels;
    },
    finishSpeech() {
      const q = state.queue;
      state.queue = [];
      q.forEach((u) => u.onend?.());
    },
  } as Window["__voice"];
}

async function holdMic(page: Page) {
  const box = (await page.getByRole("button", { name: /^Hold to talk to / }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

test("T-50: push-to-talk on a phone, the buddy answers in its own voice, barge-in and mute", async ({ browser }) => {
  mkdirSync(VIDEO, { recursive: true });
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, recordVideo: { dir: VIDEO, size: PHONE } });
  await ctx.grantPermissions(["microphone"]);
  await ctx.addInitScript(installVoiceFakes);
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Start a party" }).click();
  await page.getByLabel("Your name").fill("Mike");
  await page.getByRole("button", { name: "Open my lobby" }).click();
  await expect(page).toHaveURL(/\/party\/p[0-9a-f]+$/);
  await expect(page.getByRole("tab", { name: "Buddy chat" })).toHaveAttribute("aria-selected", "true");

  // The voice slot sits in the composer, 44 px targets, nothing scrolls sideways.
  const mic = page.getByRole("button", { name: /^Hold to talk to / });
  await expect(mic).toBeVisible();
  const mute = page.getByRole("button", { name: /^Mute .*'s voice$/ });
  for (const b of [mic, mute]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await noHorizontalScroll(page);
  await page.waitForTimeout(400);

  // Hold: the mic opens, the indicator and live transcript show.
  await holdMic(page);
  const live = page.getByRole("status").filter({ hasText: "Mic on" });
  await expect(live).toBeVisible();
  await expect.poll(() => page.evaluate(() => `${window.__voice.micOpened}${window.__voice.micError}`)).toBe("1");
  await page.evaluate(() => window.__voice.say("a cozy cave game"));
  await expect(live).toContainText("a cozy cave game");
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__voice.say("a cozy cave game where we grow glowing mushrooms", true));
  await expect(live).toContainText("glowing mushrooms");
  await page.screenshot({ path: join(OUT, "T-50-01-holding-mic-phone.png") });
  await page.waitForTimeout(500);

  // Release: the transcript goes to the buddy like typed chat.
  await page.mouse.up();
  await expect(live).toHaveCount(0);
  const log = page.getByRole("log");
  await expect(log.getByText("a cozy cave game where we grow glowing mushrooms")).toBeVisible();
  await expect(log.locator(".msg.buddy").filter({ hasText: "Love that" })).toBeVisible();

  // The reply is spoken, in the buddy's voice, and the text still shows.
  await expect.poll(() => page.evaluate(() => window.__voice.spoken.length)).toBeGreaterThan(0);
  const spoken = await page.evaluate(() => window.__voice.spoken);
  expect(spoken[0]!.text).toMatch(/^Love that/);
  expect(spoken[0]!.voice).not.toBeNull();
  expect(new Set(spoken.map((s) => s.voice)).size).toBe(1);
  await expect(mute).toContainText("🔊");
  await page.screenshot({ path: join(OUT, "T-50-02-buddy-speaking-phone.png") });
  await page.waitForTimeout(500);

  // Barge-in: holding the mic while the buddy talks stops it.
  const before = await page.evaluate(() => window.__voice.cancels);
  await holdMic(page);
  await expect.poll(() => page.evaluate(() => window.__voice.cancels)).toBeGreaterThan(before);
  await expect(mute).toContainText("🔈");
  await page.evaluate(() => window.__voice.say("pitch: Glow Caves - grow mushrooms together", true));
  await page.waitForTimeout(400);
  await page.mouse.up();
  await expect(log.getByText('Posted "Glow Caves" to the Board.')).toBeVisible();
  await page.evaluate(() => window.__voice.finishSpeech());

  // Mute: the next reply only shows.
  await page.getByRole("button", { name: /^Mute .*'s voice$/ }).click();
  const n = await page.evaluate(() => window.__voice.spoken.length);
  await page.getByLabel("Message your buddy").fill("what next?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(log.locator(".msg.buddy")).toHaveCount(3);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__voice.spoken.length)).toBe(n);
  await expect(page.getByRole("button", { name: /^Read .* replies aloud$/ })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: join(OUT, "T-50-03-muted-phone.png") });
  await page.waitForTimeout(400);

  const video = page.video();
  await ctx.close();
  await video?.saveAs(join(OUT, "T-50-push-to-talk-phone.webm"));
  rmSync(VIDEO, { recursive: true, force: true });
});

test("T-50: with no speech recognition the mic says to type instead, and typing still works", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined, configurable: true });
    Object.defineProperty(window, "SpeechRecognition", { value: undefined, configurable: true });
  });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Start a party" }).click();
  await page.getByRole("button", { name: "Open my lobby" }).click();
  const mic = page.getByRole("button", { name: /not available in this browser/ });
  await mic.click();
  await expect(page.getByRole("note")).toContainText("type instead");
  await page.getByLabel("Message your buddy").fill("hello");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("log").getByText("hello", { exact: true })).toBeVisible();
  await ctx.close();
});
