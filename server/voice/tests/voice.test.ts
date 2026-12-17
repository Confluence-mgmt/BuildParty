/** T-50 hosted voice: selection by keys, the Deepgram and ElevenLabs adapters against a mocked API, limits, a stable voice per buddy. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AURA_VOICES, ELEVEN_VOICES, MAX_TTS_CHARS, VoiceError, VoiceService, hashKey, voiceFor, type Fetch } from "../src/index.ts";

interface Call {
  url: string;
  init: RequestInit;
}

function mockFetch(respond: (url: string, init: RequestInit) => Response) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return respond(String(url), init);
  }) as unknown as Fetch;
  return { f, calls };
}

const neverCalled = mockFetch(() => {
  throw new Error("no network in ci");
});

test("no keys: hosted voice is off, the browser default stays, nothing calls out", async () => {
  const s = VoiceService.fromEnv({}, neverCalled.f);
  assert.deepEqual(s.config(), { stt: null, tts: null });
  await assert.rejects(s.speak("hi", "Pip"), (e: VoiceError) => e.status === 404);
  await assert.rejects(s.transcribe(new Uint8Array([1]), "audio/webm"), (e: VoiceError) => e.status === 404);
  assert.equal(neverCalled.calls.length, 0);
});

test("selection matrix by keys", () => {
  const cfg = (env: NodeJS.ProcessEnv) => VoiceService.fromEnv(env, neverCalled.f).config();
  assert.deepEqual(cfg({ DEEPGRAM_API_KEY: "dg" }), { stt: "deepgram", tts: "deepgram" });
  assert.deepEqual(cfg({ ELEVENLABS_API_KEY: "el" }), { stt: null, tts: "elevenlabs" });
  assert.deepEqual(cfg({ DEEPGRAM_API_KEY: "dg", ELEVENLABS_API_KEY: "el" }), { stt: "deepgram", tts: "elevenlabs" });
  assert.deepEqual(cfg({ DEEPGRAM_API_KEY: "dg", ELEVENLABS_API_KEY: "el", BP_VOICE_TTS: "deepgram" }), { stt: "deepgram", tts: "deepgram" });
  assert.deepEqual(cfg({ DEEPGRAM_API_KEY: "dg", ELEVENLABS_API_KEY: "el", BP_VOICE: "browser" }), { stt: null, tts: null });
  assert.deepEqual(cfg({ DEEPGRAM_API_KEY: "  " }), { stt: null, tts: null }, "a blank key is no key");
});

test("Deepgram speech-to-text: Nova-3 on the clip, key in the header, transcript out, audio not kept", async () => {
  const m = mockFetch(() => Response.json({ metadata: { duration: 3.2 }, results: { channels: [{ alternatives: [{ transcript: " a cozy cave game " }] }] } }));
  const s = VoiceService.fromEnv({ DEEPGRAM_API_KEY: "dg-key" }, m.f);
  const clip = new Uint8Array([26, 69, 223, 163]);
  const t = await s.transcribe(clip, "audio/webm;codecs=opus", "en-GB");
  assert.deepEqual(t, { text: "a cozy cave game", seconds: 3.2 });
  const call = m.calls[0]!;
  const url = new URL(call.url);
  assert.equal(url.origin + url.pathname, "https://api.deepgram.com/v1/listen");
  assert.equal(url.searchParams.get("model"), "nova-3");
  assert.equal(url.searchParams.get("language"), "en");
  assert.equal((call.init.headers as Record<string, string>).Authorization, "Token dg-key");
  assert.equal(call.init.body, clip);
});

test("speech-to-text limits: empty, too big, not audio, provider errors", async () => {
  const m = mockFetch(() => new Response("busy", { status: 429 }));
  const s = VoiceService.fromEnv({ DEEPGRAM_API_KEY: "dg" }, m.f);
  assert.deepEqual(await s.transcribe(new Uint8Array(), "audio/webm"), { text: "" });
  await assert.rejects(s.transcribe(new Uint8Array(3 * 1024 * 1024), "audio/webm"), (e: VoiceError) => e.status === 413);
  await assert.rejects(s.transcribe(new Uint8Array([1]), "text/html"), (e: VoiceError) => e.status === 415);
  await assert.rejects(s.transcribe(new Uint8Array([1]), "audio/ogg"), (e: VoiceError) => e.status === 429);
  const broken = VoiceService.fromEnv({ DEEPGRAM_API_KEY: "dg" }, mockFetch(() => new Response("x", { status: 500 })).f);
  await assert.rejects(broken.transcribe(new Uint8Array([1]), "audio/ogg"), (e: VoiceError) => e.status === 502);
});

test("Deepgram text-to-speech: Aura-2, the buddy's own voice every time", async () => {
  const m = mockFetch(() => new Response(new Uint8Array([0xff, 0xfb, 1, 2]), { headers: { "Content-Type": "audio/mpeg" } }));
  const s = VoiceService.fromEnv({ DEEPGRAM_API_KEY: "dg" }, m.f);
  const a = await s.speak("Love it! **Caves** it is.", "Pip");
  const b = await s.speak("Another line.", "Pip");
  assert.equal(a.voice, b.voice);
  assert.ok((AURA_VOICES as readonly string[]).includes(a.voice));
  assert.equal(a.mime, "audio/mpeg");
  assert.deepEqual([...a.audio], [0xff, 0xfb, 1, 2]);
  const url = new URL(m.calls[0]!.url);
  assert.equal(url.pathname, "/v1/speak");
  assert.equal(url.searchParams.get("model"), a.voice);
  assert.deepEqual(JSON.parse(String(m.calls[0]!.init.body)), { text: "Love it! Caves it is." }, "markdown is not read aloud");
});

test("ElevenLabs text-to-speech: Flash v2.5, xi-api-key, voice id in the path, custom voices", async () => {
  const m = mockFetch(() => new Response(new Uint8Array([1])));
  const s = VoiceService.fromEnv({ ELEVENLABS_API_KEY: "el-key" }, m.f);
  const out = await s.speak("Hi", "Moss");
  assert.ok((ELEVEN_VOICES as readonly string[]).includes(out.voice));
  const call = m.calls[0]!;
  assert.equal(new URL(call.url).pathname, `/v1/text-to-speech/${out.voice}`);
  assert.equal((call.init.headers as Record<string, string>)["xi-api-key"], "el-key");
  assert.equal(JSON.parse(String(call.init.body)).model_id, "eleven_flash_v2_5");
  const custom = VoiceService.fromEnv({ ELEVENLABS_API_KEY: "el", ELEVENLABS_VOICES: "v1, v2" }, m.f);
  assert.ok(["v1", "v2"].includes((await custom.speak("Hi", "Moss")).voice));
});

test("text-to-speech caps the characters billed per reply and refuses empty text", async () => {
  const m = mockFetch(() => new Response(new Uint8Array([1])));
  const s = VoiceService.fromEnv({ ELEVENLABS_API_KEY: "el" }, m.f);
  const out = await s.speak("word ".repeat(400), "Pip");
  assert.equal(out.chars, MAX_TTS_CHARS);
  assert.equal(JSON.parse(String(m.calls[0]!.init.body)).text.length, MAX_TTS_CHARS);
  await assert.rejects(s.speak(" ** ", "Pip"), (e: VoiceError) => e.status === 400);
});

test("a voice per buddy: stable, case and space blind, spread across a party", () => {
  assert.equal(voiceFor(AURA_VOICES, "Pip"), voiceFor(AURA_VOICES, " pip "));
  const party = ["Pip", "Moss", "Bolt", "Juno", "Wren", "Ziggy"].map((n) => voiceFor(AURA_VOICES, n));
  assert.ok(new Set(party).size >= 4, `voices: ${party.join(", ")}`);
  assert.equal(hashKey("Pip"), hashKey("Pip"));
  assert.throws(() => voiceFor([], "Pip"));
});
