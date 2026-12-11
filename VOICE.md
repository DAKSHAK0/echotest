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
