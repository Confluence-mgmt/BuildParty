// T-50 voice buddies: provider selection, transcript to chat, buddy-say to
// TTS, barge-in, mute, a stable voice per buddy, the chat's voice slot and
// call-outs by voice. Web Speech and the hosted adapters are mocked.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION, type ClientMessage } from "@buildparty/protocol";
import { VoiceController } from "../../party/src/voice/controller";
import { NO_MIC_NOTE, NO_SPEAKER_NOTE, detectVoiceEnv, planVoice } from "../../party/src/voice/select";
import { chunkForSpeech, hashKey, pickVoice } from "../../party/src/voice/voicePick";
import { WebSpeechStt, WebSpeechTts } from "../../party/src/voice/webSpeech";
import { pushToTalk, HOLD_MS } from "../../party/src/voice/pushToTalk";
import { loadHostedConfig } from "../../party/src/voice/hosted";
import type { SpeechToText, SttEvents, TextToSpeech } from "../../party/src/voice/types";
import { ChatPanel } from "../../party/src/components/ChatPanel";
import { VoiceDictate } from "../../party/src/voice/VoiceDictate";
import type { ChatEntry } from "../../party/src/lib/partyState";

/* ------------------------------------------------------------ fakes */

/** A scriptable SpeechRecognition like Chrome's. */
class FakeRecognition {
  static last?: FakeRecognition;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.started = false;
    this.onend?.();
  }
  abort() {
    this.started = false;
    this.onend?.();
  }
  /** Say words: interim first, then final. */
  hear(text: string, isFinal: boolean) {
    const result = Object.assign([{ transcript: text }], { isFinal });
    this.onresult?.({ resultIndex: 0, results: Object.assign([result], {}) });
  }
}

class FakeUtterance {
  voice?: unknown;
  lang = "";
  pitch = 1;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

function fakeSynth(voices: { name: string; lang: string }[] = [{ name: "Ava", lang: "en-US" }, { name: "Ben", lang: "en-GB" }, { name: "Chloe", lang: "fr-FR" }]) {
  const spoken: FakeUtterance[] = [];
  const synth = {
    speaking: false,
    getVoices: () => voices,
    speak: vi.fn((u: FakeUtterance) => {
      spoken.push(u);
      synth.speaking = true;
    }),
    cancel: vi.fn(() => {
      synth.speaking = false;
    }),
  };
  return { synth, spoken };
}

function fakeWin(opts: { recognition?: boolean; synth?: ReturnType<typeof fakeSynth>["synth"]; lang?: string } = {}) {
  return {
    ...(opts.recognition !== false ? { webkitSpeechRecognition: FakeRecognition } : {}),
    ...(opts.synth ? { speechSynthesis: opts.synth, SpeechSynthesisUtterance: FakeUtterance } : {}),
    navigator: { language: opts.lang ?? "en-US" },
  };
}

class MockStt implements SpeechToText {
  readonly kind = "browser" as const;
  events?: SttEvents;
  start = vi.fn((e: SttEvents) => {
    this.events = e;
  });
  stop = vi.fn(() => this.events?.onFinal(this.heard));
  abort = vi.fn(() => this.events?.onFinal(""));
  heard = "";
}

class MockTts implements TextToSpeech {
  readonly kind = "browser" as const;
  busy = false;
  speak = vi.fn((_t: string, o: { onEnd?: () => void }) => {
    this.busy = true;
    this.end = () => {
      this.busy = false;
      o.onEnd?.();
    };
  });
  cancel = vi.fn(() => {
    this.busy = false;
  });
  speaking = () => this.busy;
  end = () => {};
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).webkitSpeechRecognition;
  localStorage.clear();
});

/* ------------------------------------------------------------ selection */

describe("T-50 provider selection matrix", () => {
  const cases: [string, Parameters<typeof planVoice>[0], string, string, string | undefined][] = [
    ["Web Speech, no keys", { recognition: true, synthesis: true, recorder: true }, "browser", "browser", undefined],
    ["no recognition (Firefox), no keys", { recognition: false, synthesis: true, recorder: true }, "none", "browser", NO_MIC_NOTE],
    ["nothing at all", { recognition: false, synthesis: false, recorder: false }, "none", "none", NO_MIC_NOTE],
    ["recognition, no synthesis", { recognition: true, synthesis: false, recorder: true }, "browser", "none", NO_SPEAKER_NOTE],
    ["both hosted keys", { recognition: true, synthesis: true, recorder: true, hosted: { stt: "deepgram", tts: "elevenlabs" } }, "hosted", "hosted", undefined],
    ["hosted keys, no Web Speech", { recognition: false, synthesis: false, recorder: true, hosted: { stt: "deepgram", tts: "deepgram" } }, "hosted", "hosted", undefined],
    ["hosted TTS key only", { recognition: true, synthesis: true, recorder: true, hosted: { stt: null, tts: "elevenlabs" } }, "browser", "hosted", undefined],
    ["hosted STT key but no recorder", { recognition: true, synthesis: true, recorder: false, hosted: { stt: "deepgram", tts: null } }, "browser", "browser", undefined],
  ];
  it.each(cases)("%s", (_name, env, stt, tts, note) => {
    const plan = planVoice(env);
    expect(plan.stt).toBe(stt);
    expect(plan.tts).toBe(tts);
    expect(plan.note).toBe(note);
  });

  it("detects Web Speech, prefixed or not", () => {
    expect(detectVoiceEnv(fakeWin({ recognition: true })).recognition).toBe(true);
    expect(detectVoiceEnv({ SpeechRecognition: FakeRecognition }).recognition).toBe(true);
    expect(detectVoiceEnv({}).recognition).toBe(false);
    expect(detectVoiceEnv(fakeWin({ synth: fakeSynth().synth })).synthesis).toBe(true);
    expect(detectVoiceEnv({ speechSynthesis: {} }).synthesis).toBe(false);
  });

  it("asks the server for hosted voice only when the build turns it on", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ stt: "deepgram", tts: null })));
    expect(await loadHostedConfig("http://x", false, fetcher as unknown as typeof fetch)).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await loadHostedConfig("http://x", true, fetcher as unknown as typeof fetch)).toEqual({ stt: "deepgram", tts: null });
    const missing = vi.fn(async () => new Response("no", { status: 404 }));
    expect(await loadHostedConfig("http://x", true, missing as unknown as typeof fetch)).toBeUndefined();
  });
});

/* ------------------------------------------------------------ controller */

describe("T-50 controller", () => {
  function setup() {
    const stt = new MockStt();
    const tts = new MockTts();
    const send = vi.fn<(m: ClientMessage) => void>();
    const c = new VoiceController({ stt, tts, send, storage: localStorage });
    return { stt, tts, send, c };
  }

  it("a transcript flows to chat-to-buddy, marked as voice", () => {
    const { stt, send, c } = setup();
    c.startListening();
    expect(c.get().listening).toBe(true);
    stt.events!.onPartial("a cave game");
    expect(c.get().preview).toBe("a cave game");
    stt.heard = "a cave game with glowing mushrooms";
    c.stopListening();
    expect(send).toHaveBeenCalledWith({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: "a cave game with glowing mushrooms", via: "voice" });
    expect(c.get()).toMatchObject({ listening: false, preview: "" });
  });

  it("silence sends nothing; cancel drops what was heard", () => {
    const { stt, send, c } = setup();
    c.startListening();
    c.stopListening();
    c.startListening();
    stt.events!.onPartial("oops");
    c.cancelListening();
    expect(send).not.toHaveBeenCalled();
  });

  it("a buddy-say plays TTS in the buddy's voice", () => {
    const { tts, c } = setup();
    c.buddySaid("Love it! Caves it is.", "Pip");
    expect(tts.speak).toHaveBeenCalledWith("Love it! Caves it is.", expect.objectContaining({ voiceKey: "Pip" }));
    expect(c.get().speaking).toBe(true);
    tts.end();
    expect(c.get().speaking).toBe(false);
  });

  it("barge-in: pressing the mic stops the buddy speaking", () => {
    const { tts, c } = setup();
    c.buddySaid("Here is a long answer about caves", "Pip");
    c.startListening();
    expect(tts.cancel).toHaveBeenCalledTimes(1);
    expect(c.get().speaking).toBe(false);
  });

  it("barge-in: speech heard while the buddy talks stops it", () => {
    const { stt, tts, c } = setup();
    c.startListening();
    c.buddySaid("reply that arrives while I talk", "Pip");
    expect(tts.speak).not.toHaveBeenCalled(); // never talks over the friend
    stt.events!.onPartial("wait");
    tts.busy = true; // e.g. a reply already playing from another tab
    stt.events!.onPartial("wait, actually");
    expect(tts.cancel).toHaveBeenCalled();
  });

  it("auto-mute: a muted buddy stays quiet, muting stops it, and the choice is remembered", () => {
    const { tts, c } = setup();
    c.buddySaid("one", "Pip");
    c.setMuted(true);
    expect(tts.cancel).toHaveBeenCalled();
    c.buddySaid("two", "Pip");
    expect(tts.speak).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("buildparty.voiceMuted")).toBe("1");
    const again = new VoiceController({ stt: new MockStt(), tts: new MockTts(), send: vi.fn(), storage: localStorage });
    expect(again.get().muted).toBe(true);
  });

  it("with no speech-to-text it reports unsupported instead of listening", () => {
    const c = new VoiceController({ send: vi.fn() });
    c.startListening();
    expect(c.get()).toMatchObject({ listening: false, error: "unsupported" });
  });

  it("a blocked mic stops listening and says how to fix it", () => {
    const { stt, c } = setup();
    c.startListening();
    stt.events!.onError("denied");
    expect(c.get()).toMatchObject({ listening: false, error: "denied" });
  });
});

/* ------------------------------------------------------------ providers */

describe("T-50 Web Speech providers", () => {
  it("STT: interim words preview, final words on stop", () => {
    const stt = new WebSpeechStt(fakeWin());
    const partials: string[] = [];
    const final = vi.fn();
    stt.start({ onPartial: (t) => partials.push(t), onFinal: final, onError: vi.fn() });
    const rec = FakeRecognition.last!;
    expect(rec).toMatchObject({ started: true, continuous: true, interimResults: true, lang: "en-US" });
    rec.hear("a cave", false);
    rec.hear("a cave game", true);
    stt.stop();
    expect(partials).toEqual(["a cave", "a cave game"]);
    expect(final).toHaveBeenCalledWith("a cave game");
  });

  it("STT: abort drops the words; blocked mic is an error, silence is not", () => {
    const stt = new WebSpeechStt(fakeWin());
    const final = vi.fn();
    const onError = vi.fn();
    stt.start({ onPartial: vi.fn(), onFinal: final, onError });
    FakeRecognition.last!.hear("never mind", false);
    FakeRecognition.last!.onerror?.({ error: "no-speech" });
    stt.abort();
    expect(final).toHaveBeenCalledWith("");
    FakeRecognition.last!.onerror?.({ error: "not-allowed" });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("denied");
  });

  it("STT without the API reports unsupported", () => {
    const onError = vi.fn();
    new WebSpeechStt({}).start({ onPartial: vi.fn(), onFinal: vi.fn(), onError });
    expect(onError).toHaveBeenCalledWith("unsupported");
  });

  it("TTS: speaks in the buddy's stable voice and cancels on barge-in", () => {
    const { synth, spoken } = fakeSynth();
    const tts = new WebSpeechTts(fakeWin({ synth }));
    tts.speak("Hi! I'm Pip.", { voiceKey: "Pip" });
    tts.speak("Hi! I'm Pip.", { voiceKey: "Pip" });
    expect(spoken).toHaveLength(2);
    const [a, b] = [spoken[0]!, spoken[1]!];
    expect(a.voice).toBe(b.voice);
    expect([a.pitch, a.rate]).toEqual([b.pitch, b.rate]);
    expect((a.voice as { lang: string }).lang.startsWith("en")).toBe(true);
    expect(tts.speaking()).toBe(true);
    tts.cancel();
    expect(synth.cancel).toHaveBeenCalled();
    expect(tts.speaking()).toBe(false);
  });
});

describe("T-50 a voice per buddy", () => {
  const voices = ["Ava", "Ben", "Cora", "Dan", "Eve", "Finn"].map((name) => ({ name, lang: "en-US" }));
  it("is the same for the same buddy, whatever order the browser lists voices in", () => {
    const a = pickVoice(voices, "Pip");
    const b = pickVoice([...voices].reverse(), "Pip");
    expect(a).toEqual(b);
    expect(pickVoice(voices, " pip ")).toEqual(a);
  });
  it("differs between buddies of a party, and varies pitch even with one voice", () => {
    const names = ["Pip", "Moss", "Bolt", "Juno", "Wren", "Ziggy"];
    const picks = new Set(names.map((n) => JSON.stringify(pickVoice(voices, n))));
    expect(picks.size).toBeGreaterThanOrEqual(4);
    const one = names.map((n) => pickVoice([{ name: "Only", lang: "en-US" }], n).pitch);
    expect(new Set(one).size).toBeGreaterThan(1);
    for (const n of names) {
      const s = pickVoice(voices, n);
      expect(s.pitch).toBeGreaterThanOrEqual(0.85);
      expect(s.pitch).toBeLessThanOrEqual(1.15);
    }
  });
  it("prefers the page language, then English", () => {
    const mixed = [{ name: "Amélie", lang: "fr-FR" }, { name: "Ava", lang: "en-US" }];
    expect(pickVoice(mixed, "Pip", "fr-CA").voice?.name).toBe("Amélie");
    expect(pickVoice(mixed, "Pip", "de-DE").voice?.name).toBe("Ava");
    expect(pickVoice([], "Pip").voice).toBeUndefined();
  });
  it("hash is stable", () => {
    expect(hashKey("Pip")).toBe(hashKey("Pip"));
    expect(hashKey("Pip")).not.toBe(hashKey("Moss"));
  });
  it("long replies are read in sentences, without markdown symbols", () => {
    const parts = chunkForSpeech("**Great!** " + "A cave. ".repeat(60), 120);
    expect(parts[0]!.startsWith("Great!")).toBe(true);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
    expect(chunkForSpeech("  ")).toEqual([]);
  });
});

describe("T-50 push-to-talk gestures", () => {
  function gestures() {
    let t = 0;
    let on = false;
    const start = vi.fn(() => (on = true));
    const stop = vi.fn(() => (on = false));
    const p = pushToTalk({ start, stop, isListening: () => on, now: () => t });
    return { p, start, stop, tick: (ms: number) => (t += ms) };
  }
  it("hold to talk: release sends", () => {
    const g = gestures();
    g.p.down();
    g.tick(HOLD_MS + 200);
    g.p.up();
    expect(g.start).toHaveBeenCalledTimes(1);
    expect(g.stop).toHaveBeenCalledTimes(1);
  });
  it("tap toggles: tap to start, tap again to send", () => {
    const g = gestures();
    g.p.down();
    g.tick(80);
    g.p.up();
    expect(g.stop).not.toHaveBeenCalled();
    g.tick(2000);
    g.p.down();
    g.tick(80);
    g.p.up();
    expect(g.stop).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------------------------------------ UI */

describe("T-50 voice slot in the buddy chat", () => {
  function withSpeech() {
    (globalThis as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
  }
  const chatPanel = (chat: ChatEntry[], send = vi.fn()) => <ChatPanel buddyName="Pip" chat={chat} typing={false} send={send} />;

  it("hold the mic: the live transcript shows with a mic-on indicator, release sends it to the buddy", () => {
    withSpeech();
    const send = vi.fn();
    render(chatPanel([], send));
    const mic = screen.getByRole("button", { name: "Hold to talk to Pip" });
    const t0 = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(t0);
    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 });
    expect(screen.getByRole("status")).toHaveTextContent("Mic on");
    act(() => FakeRecognition.last!.hear("a cave game", false));
    expect(screen.getByRole("status")).toHaveTextContent("a cave game");
    act(() => FakeRecognition.last!.hear("a cave game with friends", true));
    vi.spyOn(Date, "now").mockReturnValue(t0 + 900);
    act(() => {
      fireEvent.pointerUp(mic, { button: 0, pointerId: 1 });
    });
    vi.restoreAllMocks();
    expect(send).toHaveBeenCalledWith({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: "a cave game with friends", via: "voice" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("history is not read aloud; a new buddy message is", () => {
    withSpeech();
    const { synth, spoken } = fakeSynth();
    Object.assign(globalThis, { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance });
    try {
      const old: ChatEntry[] = [{ id: 1, from: "buddy", text: "old hello" }];
      const { rerender } = render(chatPanel(old));
      expect(spoken).toHaveLength(0);
      rerender(chatPanel([...old, { id: 2, from: "me", text: "hi" }, { id: 3, from: "buddy", text: "New idea!" }]));
      expect(spoken.map((u) => u.text)).toEqual(["New idea!"]);
      fireEvent.click(screen.getByRole("button", { name: "Mute Pip's voice" }));
      expect(synth.cancel).toHaveBeenCalled();
      rerender(chatPanel([...old, { id: 2, from: "me", text: "hi" }, { id: 3, from: "buddy", text: "New idea!" }, { id: 4, from: "buddy", text: "quiet" }]));
      expect(spoken).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Read Pip's replies aloud" })).toHaveAttribute("aria-pressed", "true");
    } finally {
      delete (globalThis as Record<string, unknown>).speechSynthesis;
      delete (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
    }
  });

  it("call-outs by voice: what you say fills the text box", () => {
    withSpeech();
    let value = "";
    const onText = vi.fn((t: string) => (value = t));
    render(<VoiceDictate value={value} onText={onText} />);
    const mic = screen.getByRole("button", { name: "Say it instead" });
    fireEvent.keyDown(mic, { key: "Enter" });
    fireEvent.click(mic, { detail: 0 });
    act(() => FakeRecognition.last!.hear("the slime is too fast", false));
    expect(onText).toHaveBeenLastCalledWith("the slime is too fast");
    expect(value).toBe("the slime is too fast");
  });

  it("call-out mic hides when the browser can't recognise speech", () => {
    render(<VoiceDictate value="" onText={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Say it instead" })).toBeNull();
  });
});

describe("T-50 speech never breaks the chat", () => {
  it("a TTS that throws leaves the controller quiet, not crashed", () => {
    const tts = new MockTts();
    tts.speak = vi.fn(() => {
      throw new TypeError("Failed to set the 'voice' property");
    });
    const c = new VoiceController({ tts, send: vi.fn() });
    expect(() => c.buddySaid("hi", "Pip")).not.toThrow();
    expect(c.get().speaking).toBe(false);
  });
});
