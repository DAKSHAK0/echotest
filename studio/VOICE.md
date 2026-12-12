# Voice stress and Indian language tests

Both tools work in the browser. Opening either tool makes no agent request. Use a trusted sandbox agent and clips you have permission to process, share and retain. Stop cancels pending client requests. Work already received by an agent may still complete or incur charges. Suite files, run history and exports may contain audio and transcripts.

## Voice stress

1. Open **Voice stress**. The initial preview uses synthetic calibration pulses without words. Try synthetic traffic, restaurant sounds or white noise. The editable offline transcript example illustrates the scoring formula independently of the audio.
2. Choose a recording of a speaker, including regional speech or code switching if relevant. Each source file must decode in your browser, last 0.1 to 20 seconds and fit within 8 MB. Optionally upload a background track or a second speaker. Confirm permission and choose **Render preview**.
3. Listen at low volume. Download either 16 kHz mono WAV to reproduce the comparison. Provide the exact words of the main speaker, a label and a maximum word error rate (WER).
4. Allow local storage and choose **Add pair to suite** for repeat runs. To compare immediately, configure a JSON webhook in Agent settings before opening the lab, confirm the displayed destination and choose **Compare WER**. That comparison makes two consecutive single requests, regardless of dashboard retry or repetition settings.

The webhook gets an audio data URL and an empty message array. A response such as `{"reply":"Yes","transcript":"Can I reschedule?"}` supplies recognition output. The expected transcript stays local. Missing transcripts or transport errors produce an unavailable score. Each scenario also checks a 30-second latency limit.

| Control | Effect |
| --- | --- |
| Noise level | The signal-to-noise ratio uses root mean square over the full clip before overlap and frame loss. Lower values mean louder noise. Uploaded backgrounds repeat when short. |
| Speed | Web Audio changes playback rate from 0.75× to 1.5×, changing pitch as well as timing. |
| Telephone | High-pass and low-pass filters at 300 and 3,400 Hz approximate the speech band. |
| Frame loss | A seeded random process replaces selected 20 ms frames with silence. Short clips can differ from the requested percentage. |
| Interruption | At the selected fraction of the rendered timeline, mix a second speaker or synthetic sound, or silence the primary speaker for up to 600 ms. The overlay ends at the clip boundary. Use [Voice lab](../VOICE.md) for live barge-in and cancellation. |

Noise profiles and frame loss use fixed seeds. The browser scales peaks to avoid clipping. Synthetic ambiences are approximations. An actual restaurant or roadside recording can replace them. The mixed-speaker score compares the output with the main voice alone, so recognizing both speakers can increase WER.

The lab reports stressed WER minus clean WER in percentage points. Its descriptive robustness score is 100 times one minus the larger WER fraction, rounded to a whole number and floored at zero. For clean WER of 10% and stressed WER of 35%, the change is +25 points and robustness is 65/100. This describes one pair. Repeat with many consented recordings before drawing conclusions.

## Indian languages

The benchmark includes **40 synthetic text prompts across 14 language labels and 16 regional contexts**. They cover English, Hindi, Hinglish, Marathi, Bengali, Gujarati, Tamil, Telugu, Kannada, Malayalam, Punjabi, Assamese, Odia and Urdu. The offline illustration includes seven deliberately incorrect answers. These are scripted examples. No native speaker validation or representative accent sampling is claimed.

Filter the prompts, inspect the expected values and export the suite for CLI use. **Add filtered tests** skips cases already present. To measure responses, configure a chat or JSON webhook agent, confirm the destination and run the filtered set. Each test sends a single prompt with extraction instructions. The agent should reply with a JSON object containing a typed `value` field. Extra fields are ignored. Webhooks wrap this JSON string in their normal `reply` field. Each case also has a ten-second latency limit. Group the results by language, region or challenge to inspect failures.

- Money covers rupees, decimal values, Indian comma grouping, lakh and crore.
- Dates use 15 January 2027 in India as a fixed anchor. Past and future cues disambiguate *kal* and *parso*. An underspecified case expects `"clarify"`.
- Names and addresses require exact spelling, punctuation and script. PIN codes must be strings of six ASCII digits.
- Language switches test recognition of the final language request using an ISO 639-1 code. They do not establish fluency in the target language.

### Regional recordings

Open **Test a regional recording**, select a prompt and attach up to 1 MB of consented audio. Adjust the transcript to match what was actually said. Use a pseudonymous speaker label. The tool stores the chosen regional context and label without inferring identity, language or accent from the audio. Choose **Add speech test**, run the suite with a transcription webhook, then reopen the benchmark and inspect **Regional speech scores from run history**.

The summary averages per-result WER by agent name, language, regional context and speaker label. It excludes unscored recordings from the denominator and counts them separately. A repeated scenario contributes its representative result. Text extraction and speech recognition are separate tasks. Accents, transliteration, tokenization and unequal sample counts can affect apparent differences.

Run `node --test studio/voice.test.mjs` for the offline scoring, signal processing and corpus checks.
