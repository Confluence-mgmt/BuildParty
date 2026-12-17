# 0050: voice buddies on the browser's Web Speech API, hosted voice behind keys (T-50)

Status: accepted (orchestrator, reversible). Task: [T-50](../tasks/T-50-voice.md).
Feature page: [docs/features/voice.md](../features/voice.md).

## Decision

- **Default: the browser's Web Speech API, no key, no cost.** `SpeechRecognition`
  (Chrome, Edge, Safari; prefixed `webkitSpeechRecognition` in older builds)
  for push-to-talk with live interim words, and `speechSynthesis` (every
  current browser) for the buddy's reply. Feature-detected; where recognition
  is missing (Firefox, some in-app browsers) the mic says "type instead".
- **Push-to-talk, not always-on.** Hold the mic (release sends) or tap to
  toggle (tap again sends). This sidesteps echo cancellation, voice activity
  detection and turn detection, which always-on voice needs a media server for.
- **A stable voice per buddy.** FNV-1a hash of the buddy's name picks a voice
  from the voices for the page's language (sorted by name, so the order the
  browser lists them in does not matter) plus a small pitch and rate offset,
  so buddies differ even on a phone with one voice. The hosted adapters use the
  same hash over their own voice lists.
- **Barge-in** is client-side: pressing the mic, or the recognizer hearing
  words, cancels speech at once. The buddy never starts talking while the mic
  is on.
- **Hosted adapters, off until keys exist** (`server/voice`): Deepgram (one key
  for Nova-3 speech-to-text and Aura-2 text-to-speech) and ElevenLabs Flash
  v2.5 text-to-speech. REST only, no SDKs. Not mounted on the party server yet:
  the "go hosted" session mounts `/voice/config`, `/voice/stt`, `/voice/tts`
  behind the member token and the T-41 limiter, and builds the client with
  `VITE_VOICE_HOSTED=1`. Until then a default build never calls them.
- **Protocol 4:** `chat-to-buddy` gains an optional `via: "text" | "voice"`.
  Audio never crosses the party protocol; only the transcript does, and it is
  stored like typed chat.
- **No OpenAI speech APIs.** `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` shut
  down on 6 January 2027 (OpenAI's text-to-speech guide); the suggested
  replacement is the Realtime API's speech-to-speech model, which would replace
  Claude as the buddy's brain. The stack is Claude only (decision 0001).

## Options and prices (checked 17 December 2026, pay as you go)

Speech minutes assume ~150 words or ~900 characters per spoken minute.

| Option | Kind | Price | Per minute | Licence or terms | Verdict |
|---|---|---|---|---|---|
| Web Speech API | browser STT + TTS | free | $0 | browser vendor's service (Chrome sends audio to Google, Safari to Apple or on device) | **default** |
| Deepgram Nova-3 | hosted STT | $0.0048/min (Flux $0.0065) | $0.0048 | commercial API terms, $200 free credit | **adapter (STT)** |
| Deepgram Aura-2 | hosted TTS | $0.030 / 1k chars | ~$0.027 | commercial API terms | **adapter (TTS)** |
| ElevenLabs Flash v2.5 | hosted TTS | $0.04 / 1k chars (~75 ms) | ~$0.036 | commercial use needs a paid plan | **adapter (TTS, best voices)** |
| ElevenLabs Scribe v3 Live | hosted STT | $0.22/hour | ~$0.0037 | as above | later, if Deepgram falls short |
| OpenAI gpt-live-transcribe | hosted STT | $0.017/min | $0.017 | OpenAI terms | no: 3.5x Deepgram |
| OpenAI gpt-4o-mini-tts | hosted TTS | $12 / 1M audio tokens | ~$0.015 | deprecated, off 6 Jan 2027 | no |
| OpenAI gpt-realtime-2.1-mini | speech-to-speech | $10 in / $20 out per 1M audio tokens | ~$0.03 | replaces the LLM | no: Claude only |
| LiveKit Agents | framework (Apache-2.0) | self-host or LiveKit Cloud | provider costs + media server | open source | later, for always-on voice |
| Pipecat | framework (BSD-2-Clause) | self-host | provider costs + Python worker | open source | later, as above |

Rough cost with hosted voice on: a friend who talks 3 minutes and listens to
5 minutes of buddy speech per hour costs about $0.15 per hour with Deepgram
for both, $0.20 with ElevenLabs voices. The default costs nothing.

## Borrowed

- From LiveKit Agents and Pipecat: interruption handling (user speech cancels
  the agent's audio and drops its queue) and sentence chunking before TTS.
  Ideas only, no code: both need a WebRTC media server or a Python worker that
  this app does not run.
- From MDN's Web Speech examples: interim results for the live preview,
  `continuous` recognition while the button is held.

## Why

Mike wants voice now, with no new keys, and on phones. The browser already
ships recognition and synthesis that are good enough for short push-to-talk
turns, at zero cost. Hosted voices are better and cost money, so they wait for
a key and a "go hosted" session, the same pattern as image providers (T-25).

## Later

- Mount the `/voice/*` routes (with the limiter and member token) when a key
  exists; log hosted voice minutes in the usage meter (T-48).
- Hands-free, always-on voice (VAD, turn detection, echo cancellation) via
  LiveKit Agents or Pipecat when the app is hosted.
- On-device recognition in Chrome (`SpeechRecognition.available()` /
  `install()`, `processLocally`) once it is common, so no audio leaves the phone.
- Voice choice in the buddy's settings (the Board already has `buddy.voice`).
