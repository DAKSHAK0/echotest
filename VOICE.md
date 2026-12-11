# Voice lab

Use a recent browser on HTTPS or localhost. Wear headphones, start at a low volume, and use synthetic or consented speech. Only the browser running the lab needs microphone access.

## Try it locally

1. Open **Voice lab** and leave **Local echo** selected. Choose **Test tone**. You should hear a short 440 Hz tone and see first audio around 150 ms, the intentional local echo delay. Try **Interrupt** during playback.
2. Choose English, Hindi, Hinglish, Tamil, Bengali, Marathi or Gujarati. Edit the reference to match exactly what you plan to say. Select **Start microphone** and read aloud. A pause of 350, 650 or 1,200 ms ends the turn. Local echo plays the captured samples back. Speak again during a reply to stop playback and start a new turn.
3. Choose **Stop** and expand **Transcribe a local recording**. The last completed microphone turn is available as mono 16-bit WAV. You can download it, paste an independent transcript, or explicitly send the WAV to a transcription service. A new capture or closing the dialog clears the recording.
4. Repeat the same prompt with **Added white noise** set to low or high. This mixes random samples with peak amplitudes of 0.008 or 0.035 relative to full scale, after speech detection. Compare transcripts and scores. Different recordings and random noise can change results.

For optional recognition, enter a trusted OpenAI-compatible transcription endpoint such as `https://api.openai.com/v1/audio/transcriptions`, its model ID and an optional temporary bearer token. **Send recording and transcribe** sends only the WAV and model in a multipart POST. The response must include a string field named `text`. Providers may charge for requests and must allow your browser origin through CORS. The app keeps the token in the dialog and never writes it to history. For shared installations, use a trusted proxy and avoid entering long-lived credentials.

## Understanding results

- **First audio** measures elapsed time from sending the end-of-turn event to receipt of the first valid audio frame. It excludes silence detection time and device playback delay. A text-only response has no timing.
- **Interruptions** counts spoken and manual cancellations of pending or playing responses. The client stops playback and signals cancellation. The count cannot prove that the remote model stopped computing.
- **Word error rate** is the minimum number of word substitutions, insertions and deletions divided by reference word count. For example, one substitution across five words yields 20%. Insertions can push WER above 100%. The scorer uses lowercase NFC text and groups Unicode letters, marks and numbers. Punctuation separates words. Different scripts and transliterations are different tokens. Empty references use a denominator of one. WER measures transcript similarity, not accent or pronunciation quality.
- **Silence detection** uses a fixed RMS threshold of 0.014 on input frames. Quiet speakers may be missed and noisy rooms can trigger interruptions. Each turn is capped at 30 seconds and each session at five minutes.

## Test a streaming adapter

Select **Streaming agent**, enter a trusted WebSocket endpoint and try **Test tone** first. Use WSS or local WS on loopback. A browser may block insecure sockets from HTTPS. This is a lightweight EchoTest protocol. A provider that uses other event names, authentication, codecs or sample rates requires an adapter. Keep provider secrets server-side, validate the browser origin and restrict access. Do not include tokens in URLs.

The client sends JSON text messages. Every `audio` message carries a base64-encoded, mono, signed PCM16 little-endian frame without a WAV header. Sample rate follows the browser audio context for microphone sessions and is 16000 for test tones. The reference transcript stays local.

```jsonl
{"type":"start","turn":0,"language":"English","locale":"en-IN","sampleRate":48000,"format":"pcm_s16le","channels":1}
{"type":"audio","turn":1,"data":"AEAAwA=="}
{"type":"commit","turn":1}
```

The adapter can process frames immediately. After `commit`, return any combination of transcript, reply text and audio frames with the same numeric turn ID. Finish with `done` within 60 seconds. Transcript and reply events replace prior text. Keep each string within 5,000 characters and each encoded audio frame within 65,536 characters. Return audio in the announced format and sample rate. The two-sample frames here only illustrate encoding.

```jsonl
{"type":"transcript","turn":1,"text":"Can I change my appointment?"}
{"type":"reply","turn":1,"text":"Yes. Which day works?"}
{"type":"audio","turn":1,"data":"AEAAwA=="}
{"type":"done","turn":1}
```

On interruption, the client sends `{"type":"cancel","turn":1}`. Discard outstanding work for that turn. The next turn uses a new ID. Late frames from cancelled turns are ignored. Stop or close ends the connection.

## Run a repeatable audio test

For an automated regression check, attach a short audio clip to a single-turn webhook scenario and set the customer turn to the expected transcript. Use a WAV below 1 MB, roughly nine seconds at 48 kHz. Set `maxWer` to a fraction such as `0.2` and have the webhook return `{"reply":"Yes","transcript":"Can I change my appointment?"}`. The suite runner sends a recorded clip over HTTP. The interactive WebSocket lab is separate and does not save measurements to run history. Keep private recordings out of exports and CI artifacts.

## Connect a native voice provider

The optional local launcher serves the dashboard with provider SDKs. It does not dial phone numbers. Use a development agent without real-world actions, a private test room, and a trusted computer. Only use audio you have permission to share. The provider can charge for sessions, record audio, retain transcripts or invoke tools according to your configuration. Starting the launcher does not create calls.

1. Use the source checkout and Node.js 22.14 or newer. Set the environment variables for one provider in your terminal or secret manager. Only the launcher needs these credentials. Never commit keys, put them in HTML or paste them into the dashboard.
2. Run the following from the repository root.

```sh
cd providers
npm ci
npm start
```

3. Open [the local dashboard](http://127.0.0.1:3218/). Under **Voice lab**, choose the provider. Confirm microphone sharing and select **Join voice session**. Use headphones and speak the reference prompt. Select **Stop** to leave. The browser requests a session only after opt-in. **Export metrics** downloads timing data as JSON.
4. Stop the launcher with Ctrl+C. It listens only on 127.0.0.1 and checks Host and Origin. It assumes a trusted single-user computer. Do not expose or tunnel it to a network. A process running on the same computer could request credentials or start billable sessions. The connector code and provider SDKs execute on the local dashboard origin. Use a separate browser profile for sensitive work.

| Provider | Required environment variables | What happens when you join |
| --- | --- | --- |
| OpenAI Realtime | `OPENAI_API_KEY` | Creates a 60-second client secret for WebRTC SDP negotiation. The model defaults to `gpt-realtime`. Set `OPENAI_REALTIME_MODEL` to override. Uses server VAD, automatic interruption and input transcription. This opens a new model session with default instructions. |
| LiveKit | `LIVEKIT_URL` (wss), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_ROOM` | Issues a five-minute join grant for one room and publishes the microphone. Run an agent in the room or configure dispatch separately. All remote speakers are treated as the agent. Only final transcription segments published by participants are shown. |
| Vapi | `VAPI_PUBLIC_KEY`, `VAPI_ASSISTANT_ID` | Starts a web call through the Vapi browser SDK. Use a publishable key scoped to the testing origin and assistant. The key is visible to the browser. Enable transcript and speech-update client messages for transcript and overlap measurements. |
| Retell | `RETELL_API_KEY`, `RETELL_AGENT_ID` | Creates a v3 web call server-side and passes its gateway grant to RetellWebClient. This SDK path provides audio and call lifecycle events only. The report includes session duration. Speech boundaries and transcription are unavailable. |
| ElevenLabs | `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID` | Gets a signed WebSocket URL for an existing agent. Uses ElevenLabs conversation mode, messages and VAD scores when supplied. User speech threshold is 0.5. |

The optional SDKs install in `providers/` only. GitHub Pages and the standalone HTML continue to support local playback and custom WebSockets. Native provider connections require the launcher. The SDK controls turn detection and interruptions in native sessions. White noise, forced interruption, test tones and WAV download are restricted to the direct audio paths. The language selector changes the reference phrase and does not reconfigure a hosted agent. Browser microphone access, provider account permissions, autoplay and firewalls can affect connection quality. Reload after changing provider settings or updating the launcher.

## Read the timing report

- **Input silence** is the percentage of captured samples in below-threshold frames, including pauses while listening to the agent. **Longest quiet** is the longest such contiguous interval. Native sessions use elapsed time between provider speech events and require at least one observed user speech onset.
- **Interruptions** count local cancellations, separated into spoken and manual events. Native sessions count user speech starting during reported agent speech. Event order and network delays can affect this measurement. An overlap need not interrupt server-side playback.
- **Audio gaps** are local estimates. A capture gap means microphone frame delivery lagged its expected interval by over 150 ms. A playback gap means the next frame arrived over 120 ms after the playback queue ran dry within one reply. Scheduling delays, throttled tabs and main-thread work can produce gaps without network packet loss. The sum of gaps can double-count simultaneous delays.
- **Network events** count available OpenAI disconnection, LiveKit reconnecting or Vapi connection-warning events. The other SDKs do not expose equivalent events in these adapters. Missing values are shown as a dash and exported as null.
- **Speech delay** in native sessions runs from the reported end of user speech to the next reported agent speech onset. It differs from first audio in the direct PCM paths. The report identifies the timing basis and includes individual delays, nearest-rank p95, and the first 500 detected issues with elapsed timestamps. Export excludes recordings, transcripts, URLs and credentials.

### Offline verification

Run `node --test voice.test.mjs providers/adapters.test.mjs` from the root. These tests mock the provider APIs and SDK events. They do not require provider dependencies, credentials or network access outside loopback. They check request and event formats, grant handling, teardown and timing calculations. Live service compatibility still requires an authorized test account.
