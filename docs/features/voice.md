# Voice buddies (T-50)

Talk to your buddy instead of typing, and hear it answer in its own voice, on
phones too. Decision and prices: [0050-voice](../decisions/0050-voice.md).

## What it does

- **Push-to-talk.** The mic in the buddy chat's composer: hold it and release
  to send, or tap once to start and tap again to send (Enter or Space toggle it
  from the keyboard). While the mic is on, a red "Mic on" sign shows above it
  with the words heard so far. What you said is sent to your buddy as a normal
  chat message (`chat-to-buddy` with `via: "voice"`) and shows in the chat.
- **The buddy speaks.** New buddy replies are read aloud in that buddy's own
  voice, stable across sessions (picked from the buddy's name). The text still
  shows. History that was already in the chat is not read.
- **Mute.** The speaker button next to the mic turns buddy speech off and on;
  muting stops it mid-sentence. The choice is remembered on the device
  (`localStorage` `buildparty.voiceMuted`).
- **Barge-in.** Pressing the mic, or starting to speak, stops the buddy at once.
  The buddy never starts talking while your mic is on.
- **Call-outs by voice.** In the call-out sheet, "Say it instead" fills the
  text box with what you say; you can edit it before sending.
- **Silent mode.** On Safari 16.4+ speech uses the `ambient` audio session, so
  it follows the phone's silent switch. Other browsers give pages no way to
  read it; use mute.
- **No voice in this browser?** The mic stays, and tapping it says "type
  instead". If the browser can't speak, replies only show as text.

## How it works

| Piece | Where |
|---|---|
| Provider interfaces (`SpeechToText` streams partials and a final; `TextToSpeech` speaks with a voice key) | `app/web/party/src/voice/types.ts` |
| Default providers on the Web Speech API | `voice/webSpeech.ts` |
| Hosted providers, client side (MediaRecorder clip to `/voice/stt`, audio from `/voice/tts`) | `voice/hosted.ts` |
| Selection: hosted when the server has a key, else browser, else text with a note | `voice/select.ts` |
| Push-to-talk, barge-in, mute, the chat hook-up (no React) | `voice/controller.ts`, `voice/pushToTalk.ts` |
| A voice per buddy, sentence chunking | `voice/voicePick.ts` |
| The dock slot (mic, mute, indicator, note) | `voice/VoiceSlot.tsx` + `voice/voice.css`, placed once in `ChatPanel.tsx` |
| Call-out dictation | `voice/VoiceDictate.tsx`, placed once in `CalloutSheet.tsx` |
| Hosted adapters, server side: Deepgram STT + TTS, ElevenLabs TTS, limits | `server/voice/` |
| Protocol 4: `chat-to-buddy.via` | `packages/protocol/src/index.ts` |

The buddy's logic is unchanged: a spoken message reaches it as text. The UI
tasks can restyle or move `VoiceSlot` without touching the voice code.

### Hosted voice (off)

`server/voice` `VoiceService.fromEnv()` turns on with keys:
`DEEPGRAM_API_KEY` (speech-to-text and text-to-speech), `ELEVENLABS_API_KEY`
(text-to-speech, preferred), optional `ELEVENLABS_VOICES`, `BP_VOICE_TTS`
(`deepgram` or `elevenlabs`), and `BP_VOICE=browser` to force it off. Limits:
600 characters read per reply, 2 MB per clip, audio types only. The routes are
not mounted yet (see "Limits").

## How to test it

- `make web-test`: unit tests `app/web/tests/unit/voice.test.tsx` (selection
  matrix, transcript to chat, TTS on buddy-say, barge-in, mute, voice per
  buddy, gestures, the chat slot, call-out dictation) and the Playwright test
  `app/web/tests/e2e/voice.spec.ts` (phone size, Chromium's fake microphone, a
  scripted recognizer and a recording `speechSynthesis`; writes screenshots and
  `T-50-push-to-talk-phone.webm` to `BP_SCREENSHOT_DIR`).
- `make voice-test`: `server/voice` against a mocked Deepgram and ElevenLabs.
- By hand: `npm run mock` and `npm run dev` in `app/web`, open the lobby in
  Chrome or Safari, hold the mic and talk.
- No live test is needed: the default provider has no key and no cost.

## Limits

- Web Speech recognition is a browser service: Chrome sends the audio to
  Google, Safari to Apple (or recognizes on the device). Firefox has none.
  Quality and languages vary by browser.
- Hosted speech-to-text sends the clip after release, so it has no live preview
  words (the indicator shows "…").
- The hosted `/voice/*` routes are not mounted: that needs the member token,
  the T-41 limiter entry and a usage line (T-48), and is parked for the "go
  hosted" session with the keys.
- Voices depend on what the device has installed; the same buddy can sound
  different on two different phones (but always the same on one).
- Push-to-talk only; hands-free voice is "Later" in the decision.

## Borrowed from

- [LiveKit Agents](https://github.com/livekit/agents) (Apache-2.0) and
  [Pipecat](https://github.com/pipecat-ai/pipecat) (BSD-2-Clause): interruption
  handling (user speech cancels the agent's audio and its queue) and sentence
  chunking before text-to-speech. Ideas only, no code copied.
- MDN's Web Speech API examples: interim results for the live preview,
  `continuous` recognition while the button is held.
- Deepgram and ElevenLabs REST API docs for the two hosted adapters.

## Needs Mike

Optional keys are parked in [launch.md](../launch.md) under "Needs Mike":
`DEEPGRAM_API_KEY` and/or `ELEVENLABS_API_KEY` for the "go hosted" session.
The voice lines in `docs/legal/privacy.md` go with the rest of the legal
drafts' review.
