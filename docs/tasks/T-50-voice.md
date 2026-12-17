# T-50: voice buddies

Source brief: build-process/m7/T-50.md (orchestrator, Dec 17 2026). Copied here unchanged below the first line.

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-50. Allowed protected paths: none.
Start now. Runs alongside T-47, T-48 and the UI tasks.

Files you own:

- app/web/party/src/voice/ (new)
- server/voice/ (new)
- a voice section in the buddy runtime: the input and output hooks only, not the buddy's logic
- protocol additions (additive, with a version bump)
- docs/features/voice.md

UI: put the mic control into the buddy dock through a single slot component. If UI-1 or UI-2 is merged, use their primitives; otherwise keep it minimal, and the UI tasks restyle it later.

## Goal

Friends can talk to their buddy instead of typing, and hear it answer in its own voice, on phones as well. This is a big part of the party feel.

## Do

1. **Borrow first.** Research how the leading voice-agent stacks do browser voice today: realtime speech-to-speech APIs, LiveKit Agents (Apache 2.0), Pipecat (BSD), browser Web Speech. Record the choice in docs/decisions/<n>-voice.md, with the costs per minute for each option.
2. **Provider interface.**
   - `SpeechToText`: streaming transcription.
   - `TextToSpeech`: a voice per buddy.
   - Default provider with no key: the browser's Web Speech API (SpeechRecognition and speechSynthesis), wherever the browser supports it. Feature-detect it, and fall back to text with a clear note.
   - Quality adapters, OFF until keys exist: a hosted STT (for example Deepgram or OpenAI) and a hosted TTS (for example ElevenLabs or OpenAI). Check the current APIs and their commercial terms.
   - No new key is required for `ci` or for the default to work.
3. **Interaction.**
   - Push-to-talk (hold the mic, or tap to toggle on desktop) with a live transcript preview. Release sends it as chat-to-buddy.
   - The buddy's reply is spoken in its own voice (picked per buddy from the available voices, and stable per buddy). The text still shows.
   - An auto-mute toggle.
   - Barge-in: talking stops the buddy speaking.
   - Respect the phone's silent mode where the browser allows it.
4. **Privacy.** No audio is stored by default. Transcripts are stored like chat. Show an indicator while the mic is on. Add a short line to the privacy draft (T-42), or note it in docs/launch.md "Needs Mike" if T-42 isn't merged.
5. **Call-outs by voice.** While in call-out mode (T-21), a spoken description fills the text box.

## Tests

- Provider selection matrix (Web Speech present or absent; keys present or absent, using mocked adapters).
- A transcript flows to chat-to-buddy, and a buddy-say plays TTS (mocked).
- Barge-in stops playback.
- A Playwright test with a fake media stream and a mocked SpeechRecognition on phone size.
- Live (optional, within the $200 line): none needed for the default provider.

## Done when

- `ci` is green. docs/features/voice.md and the decision doc are written.
- The PR has a short screen recording of push-to-talk on phone size.
- PROGRESS.md marks T-50 done.
