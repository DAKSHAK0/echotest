import { voiceMetrics } from "./voice-metrics.mjs";
// Keep the scoring functions independent of browser APIs for CLI evaluation.
function words(text) {
  if (typeof text !== "string" || text.length > 20000)
    throw Error("Provide a transcript up to 20,000 characters.");
  const tokens =
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (tokens.length > 2500)
    throw Error("Transcripts support up to 2,500 words.");
  return tokens;
}

export function wordErrorRate(reference, actual) {
  const a = words(reference),
    b = words(actual);
  const distance = Uint16Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prior = i - 1;
    distance[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = distance[j];
      distance[j] = Math.min(
        above + 1,
        distance[j - 1] + 1,
        prior + Number(a[i - 1] !== b[j - 1]),
      );
      prior = above;
    }
  }
  return distance[b.length] / Math.max(1, a.length);
}

export function voiceEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("Enter a full WebSocket URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== "wss:" && !(local && url.protocol === "ws:"))
  )
    throw Error(
      "Use wss:// or local ws:// without embedded credentials or fragments.",
    );
  return url.href;
}

export function encodePcm(samples, noise = 0) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((value, i) => {
    const mixed = value + (Math.random() * 2 - 1) * noise;
    view.setInt16(
      i * 2,
      Math.round(Math.min(1, Math.max(-1, mixed)) * 32767),
      true,
    );
  });
  return btoa(String.fromCharCode(...bytes));
}
export function decodePcm(data) {
  if (typeof data !== "string" || !data.length || data.length > 65536)
    throw Error("Expected a short PCM16 audio frame.");
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  if (!bytes.length || bytes.length % 2)
    throw Error("Corrupt PCM16 audio frame.");
  const view = new DataView(bytes.buffer);
  return Float32Array.from(
    { length: bytes.length / 2 },
    (_, i) => view.getInt16(i * 2, true) / 32768,
  );
}

// Detect activity before adding noise. Count sample duration, not UI timer ticks.
export function speechGate(pauseMs, threshold = 0.014) {
  let talking = false,
    quietMs = 0,
    duration = 0;
  return (samples, rate) => {
    const ms = (samples.length / rate) * 1000;
    const rms = Math.sqrt(
      samples.reduce((sum, x) => sum + x * x, 0) / samples.length,
    );
    const voiced = rms >= threshold;
    const start = voiced && !talking;
    talking ||= voiced;
    quietMs = voiced ? 0 : quietMs + ms;
    const active = talking;
    duration += active ? ms : 0;
    const commit = active && (quietMs >= pauseMs || duration >= 30000);
    if (commit) {
      talking = false;
      duration = 0;
    }
    return { start, active, commit, rms, quietMs };
  };
}

// Convert the captured post-noise frames to the exact mono WAV sent for recognition.
export function voiceWav(frames, rate) {
  const samples = frames.map((data) =>
    Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)),
  );
  const bytes = samples.reduce((total, b) => total + b.length, 0);
  const view = new DataView(new ArrayBuffer(44));
  function tag(i, s) {
    for (const ch of s) view.setUint8(i++, ch.charCodeAt(0));
  }
  tag(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, bytes, true);
  return new Blob([view, ...samples], { type: "audio/wav" });
}
export async function transcribeTurn({ clip, url, model, key, signal }) {
  let dest;
  try {
    dest = new URL(url);
  } catch {
    throw Error("Enter a full transcription URL.");
  }
  if (
    dest.username ||
    dest.password ||
    dest.hash ||
    !(
      dest.protocol === "https:" ||
      (dest.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(dest.hostname))
    )
  )
    throw Error(
      "Use HTTPS or local HTTP without embedded credentials or fragments.",
    );
  if (!model.trim()) throw Error("Enter a transcription model.");
  const body = new FormData();
  body.append("model", model);
  body.append("file", clip, "turn.wav");
  const result = await fetch(dest, {
    method: "POST",
    body,
    redirect: "error",
    credentials: "omit",
    headers: key ? { Authorization: "Bearer " + key } : {},
    signal: AbortSignal.any([
      AbortSignal.timeout(60000),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!result.ok) throw Error("Transcription HTTP " + result.status);
  const { text } = await result.json();
  if (typeof text !== "string" || text.length > 5000)
    throw Error("Expected a transcript string up to 5,000 characters.");
  return text;
}

// Batch microphone samples off the main thread. Older browsers use ScriptProcessor.
async function microphoneNode(context, onFrame) {
  if (context.audioWorklet && globalThis.AudioWorkletNode) {
    const code = `class FrameSource extends AudioWorkletProcessor {
      constructor(){super();this.samples=new Float32Array(1024);this.i=0}
      process(inputs){
        for(const sample of inputs[0][0]||[]){
          this.samples[this.i++]=sample;
          if(this.i===this.samples.length){this.port.postMessage(this.samples);this.i=0;}
        }
        return true;
      }
    }
    registerProcessor("echotest-frame",FrameSource);`;
    const blobUrl = URL.createObjectURL(
      new Blob([code], { type: "text/javascript" }),
    );
    try {
      await context.audioWorklet.addModule(blobUrl);
      const node = new AudioWorkletNode(context, "echotest-frame");
      node.port.onmessage = (e) => onFrame(e.data);
      return node;
    } catch (error) {
      if (!context.createScriptProcessor) throw error;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }
  const node = context.createScriptProcessor(2048, 1, 1);
  node.onaudioprocess = (e) => onFrame(e.inputBuffer.getChannelData(0));
  return node;
}

const presets = [
  ["English", "en-IN", "Can I reschedule my appointment for Friday?"],
  ["Hindi", "hi-IN", "क्या मैं अपनी अपॉइंटमेंट शुक्रवार को बदल सकता हूँ?"],
  [
    "Hinglish",
    "hi-IN",
    "Meri appointment Friday ko reschedule kar sakte hain?",
  ],
  ["Tamil", "ta-IN", "எனது சந்திப்பை வெள்ளிக்கிழமைக்கு மாற்ற முடியுமா?"],
  ["Bengali", "bn-IN", "আমি কি আমার অ্যাপয়েন্টমেন্ট শুক্রবারে বদলাতে পারি?"],
  ["Marathi", "mr-IN", "माझी अपॉइंटमेंट शुक्रवारवर बदलता येईल का?"],
  ["Gujarati", "gu-IN", "શું મારી મુલાકાત શુક્રવાર માટે બદલી શકાય?"],
];
const markup = `
<header><h2 id="vl-heading">Voice lab</h2><button type="button" aria-label="Close voice lab" id="vl-close">Close</button></header>
<p>Read a prompt aloud, pause for a reply, then speak over it to test interruptions. Wear headphones.</p>
<fieldset>
<div class="vl-grid">
<label>Connection<select id="vl-mode"><option value="local">Local echo</option><option value="remote">Streaming agent</option><option value="openai">OpenAI Realtime</option><option value="livekit">LiveKit</option><option value="vapi">Vapi</option><option value="retell">Retell</option><option value="elevenlabs">ElevenLabs</option><option value="elevenlabs">ElevenLabs</option></select></label>
<label>Prompt language<select id="vl-lang">${presets.map(([name], i) => '<option value="' + i + '">' + name + "</option>").join("")}</select></label>
</div>
<div id="vl-remote" hidden><label>Agent WebSocket URL<input id="vl-url" type="url" placeholder="wss://example.org/voice"></label></div>
<label>Reference transcript<textarea id="vl-reference" maxlength="5000" rows="2"></textarea></label>
<div id="vl-processing" class="vl-grid"><label>Added white noise<select id="vl-noise"><option value="0">Off</option><option value="0.008">Low</option><option value="0.035">High</option></select></label>
<label>End of turn<select id="vl-pause"><option value="350">350 ms silence</option><option value="650" selected>650 ms silence</option><option value="1200">1.2 s silence</option></select></label></div>
<div id="vl-native" hidden><p id="vl-setup"></p><label><input type="checkbox" id="vl-consent"> I agree to stream my microphone to this provider. Charges and recording policies may apply.</label></div>
</fieldset>
<p id="vl-privacy"></p>
<div class="vl-controls"><button class="primary" id="vl-start">Start microphone</button><button id="vl-test">Test tone</button><button id="vl-cut" disabled>Interrupt</button><button id="vl-stop" disabled>Stop</button></div>
<meter id="vl-level" aria-label="Input volume" value="0" min="0" max="1"></meter>
<p role="status" id="vl-status">Ready</p>
<div class="vl-results"><div><span id="vl-firstName">First audio</span><strong id="vl-first">—</strong></div><div>Interruptions<strong id="vl-count">0</strong></div><div>Word error rate<strong id="vl-wer">—</strong></div></div>
<div class="vl-results vl-stats"><div>Input silence<strong id="vl-silence">—</strong></div><div>Longest quiet<strong id="vl-longest">—</strong></div><div><span id="vl-dropname">Audio gaps</span><strong id="vl-drops">—</strong></div></div>
<p id="vl-breakdown">Session timing and interruption counts contain no recordings.</p>
<button id="vl-export" disabled>Export metrics</button>
<label>Recognized transcript<textarea id="vl-actual" maxlength="5000" rows="2" placeholder="Paste a transcript to calculate word error rate"></textarea></label>
<p id="vl-reply"></p>
<details id="vl-recognizer">
<summary>Transcribe a local recording</summary>
<p>Start the local microphone, speak and wait for playback, then press Stop. Download the last turn or send it to a trusted transcription service. The service may charge for audio.</p>
<div class="vl-controls"><button disabled id="vl-wav">Download WAV</button></div>
<label>Transcription URL<input type="url" id="vl-stt" placeholder="https://api.openai.com/v1/audio/transcriptions"></label>
<div class="vl-grid"><label>Model<input id="vl-model" value="whisper-1"></label>
<label>Token (optional)<input type="password" autocomplete="off" id="vl-key"></label></div>
<button disabled id="vl-send">Send recording and transcribe</button>
<p id="vl-progress" role="status"></p>
</details>
<p id="vl-explain">First audio measures time from end-of-turn signal to the first received audio frame. Lower word error rates indicate a closer match.</p>
`;

export function openVoiceLab() {
  const dialog = document.createElement("dialog");
  dialog.className = "vl";
  dialog.setAttribute("aria-labelledby", "vl-heading");
  dialog.innerHTML = markup;
  document.body.append(dialog);
  const get = (k) => dialog.querySelector("#vl-" + k);
  const say = (msg) => (get("status").textContent = msg);
  let session = null,
    clip = null,
    uploader = null;
  get("wav").onclick = () => {
    if (!clip) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(clip);
    a.download = "echotest-turn.wav";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  get("send").onclick = async () => {
    if (!clip || uploader || session) return;
    uploader = new AbortController();
    controls();
    get("progress").textContent = "Transcribing…";
    try {
      get("actual").value = await transcribeTurn({
        clip,
        url: get("stt").value,
        model: get("model").value,
        key: get("key").value,
        signal: uploader.signal,
      });
      score(true);
      get("progress").textContent =
        "Transcript received. See word error rate above.";
    } catch (e) {
      get("progress").textContent = e.message;
    } finally {
      uploader = null;
      controls();
    }
  };
  function score(received = false) {
    const reference = get("reference").value,
      actual = get("actual").value;
    try {
      get("wer").textContent =
        (actual.trim() || received === true) && reference.trim()
          ? (100 * wordErrorRate(reference, actual)).toFixed(1) + "%"
          : "—";
    } catch (e) {
      say(e.message);
      get("wer").textContent = "—";
    }
  }
  get("actual").oninput = get("reference").oninput = score;
  get("lang").onchange = () => {
    get("reference").value = presets[+get("lang").value][2];
    get("actual").value = "";
    score();
  };
  get("lang").onchange();
  const remote = () => get("mode").value === "remote";
  const native = () => !["local", "remote"].includes(get("mode").value);
  let summary;
  function showMetrics() {
    if (!session) return;
    const m = (summary = session.metrics.summary());
    const val = (v, unit = "") => (v == null ? "—" : v + unit);
    get("silence").textContent = val(m.silencePct, "%");
    get("longest").textContent = val(m.longestSilenceMs, " ms");
    get("drops").textContent =
      m.captureGaps == null
        ? val(m.connectionWarnings)
        : String(m.captureGaps + m.playbackGaps);
    get("count").textContent =
      m.speechInterruptions == null
        ? "—"
        : String(m.speechInterruptions + (m.manualInterruptions || 0));
    get("breakdown").textContent =
      m.captureGaps == null
        ? "Provider signals · " +
          val(m.speechInterruptions) +
          " overlaps · response p95 " +
          val(m.p95Ms, " ms")
        : m.speechInterruptions +
          " spoken · " +
          m.manualInterruptions +
          " manual · " +
          m.captureGaps +
          " capture gaps · " +
          m.playbackGaps +
          " playback gaps";
    if (native()) get("first").textContent = val(m.latenciesMs.at(-1), " ms");
    get("export").disabled = false;
  }
  get("export").onclick = () => {
    if (!summary) return;
    showMetrics();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(summary, null, 2)], {
        type: "application/json",
      }),
    );
    a.download = "voice-metrics.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  function beginMetrics(s) {
    s.metrics = voiceMetrics(get("mode").value);
    get("dropname").textContent = native() ? "Network events" : "Audio gaps";
    get("firstName").textContent = native() ? "Speech delay" : "First audio";
    s.refresh = setInterval(showMetrics, 500);
    showMetrics();
  }
  async function connectNative() {
    if (!globalThis.echoVoice || !get("consent").checked) return;
    const name = get("mode").value;
    const s = (session = { controller: new AbortController() });
    clip = null;
    get("actual").value = get("reply").textContent = "";
    score();
    controls();
    say("Joining session…");
    beginMetrics(s);
    s.limit = setTimeout(
      () => stop("Session ended after five minutes."),
      300000,
    );
    s.replyTimeout = setTimeout(
      () => stop("Provider connection timed out."),
      45000,
    );
    try {
      await globalThis.echoVoice.start(
        name,
        (type, value) => {
          if (s !== session) return;
          s.metrics.event(type, value);
          if (type === "live") {
            clearTimeout(s.replyTimeout);
            say("Connected. Speak to your agent.");
          }
          if (type === "ended") stop("Session ended.");
          if (type === "error")
            stop("Provider error. Check your settings and microphone.");
          if (type === "dropout") say("Network interruption detected.");
          if (type === "transcript" && typeof value === "string") {
            get("actual").value = value.slice(0, 5000);
            score(true);
          }
          if (type === "reply" && typeof value === "string")
            get("reply").textContent = "Agent · " + value.slice(0, 5000);
          if (type === "agent" && value) say("Agent speaking…");
          if (type === "agent" && !value) say("Listening…");
          showMetrics();
        },
        s.controller.signal,
      );
    } catch (e) {
      if (s === session)
        stop(
          /^Configure [A-Z_]+$|^Provider HTTP \d+$/.test(e.message)
            ? e.message
            : "Connection failed. Check credentials, provider and microphone.",
        );
    }
  }

  function controls() {
    const sdk = native();
    get("native").hidden = !sdk;
    get("processing").hidden = sdk;
    get("level").hidden = sdk;
    get("explain").hidden = sdk;
    get("setup").textContent = globalThis.echoVoice
      ? "Uses the local provider configuration. Your provider handles turn detection. Speech timing and transcripts depend on SDK events."
      : "Use the local provider launcher. From the providers folder, run npm ci and npm start, then open http://127.0.0.1:3218. See VOICE.md for credentials.";
    if (globalThis.echoVoice && get("mode").value === "retell") {
      get("setup").textContent =
        "Retell uses its gateway for audio. This connector exposes session duration only. Transcripts and turn timing are unavailable.";
    }
    get("consent").disabled = !globalThis.echoVoice;
    get("start").textContent = sdk ? "Join voice session" : "Start microphone";
    get("privacy").hidden = sdk;
    get("remote").hidden = !remote();
    get("privacy").textContent = remote()
      ? "Starting the mic streams audio immediately. Test tone sends a generated sound. Use only a trusted adapter implementing the EchoTest voice protocol."
      : "Local echo plays back your audio on this device. No recognition runs here. Test tone plays a brief sound without using the mic.";
    get("recognizer").hidden = remote() || sdk;
    get("wav").disabled = !clip || !!session;
    get("send").disabled = !clip || !!session || !!uploader;
    dialog.querySelector("fieldset").disabled = !!session || !!uploader;
    get("start").disabled =
      (sdk && (!globalThis.echoVoice || !get("consent").checked)) ||
      !!session ||
      !!uploader ||
      !navigator.mediaDevices?.getUserMedia ||
      !globalThis.AudioContext;
    get("test").hidden = get("cut").hidden = sdk;
    get("test").disabled =
      sdk || !!session || !!uploader || !globalThis.AudioContext;
    get("stop").disabled = !session;
    get("cut").disabled = !session?.pending;
  }
  get("consent").onchange = controls;
  get("mode").onchange = () => {
    if (summary)
      say("Showing previous session metrics until you start a new session.");
    else say("Ready");
    get("consent").checked = false;
    controls();
  };
  controls();
  if (get("start").disabled)
    say(
      "Microphone unavailable. Try a recent browser on HTTPS or localhost. Transcript scoring works offline.",
    );

  function stop(message = "Stopped") {
    uploader?.abort();
    const s = session;
    showMetrics();
    session = null;
    get("consent").checked = false;
    clearInterval(s?.refresh);
    s?.controller?.abort();
    if (s) {
      clearInterval(s.timer);
      clearTimeout(s.limit);
      clearTimeout(s.replyTimeout);
      clearTimeout(s.playTimer);
      s.socket?.close();
      s.stream?.getTracks().forEach((track) => track.stop());
      s.node?.disconnect();
      s.node?.port?.close();
      s.context?.close().catch(() => {});
    }
    get("level").value = 0;
    controls();
    say(message);
  }
  get("stop").onclick = () => stop();
  get("close").onclick = () => dialog.close();
  const leave = () => stop();
  window.addEventListener("pagehide", leave);
  dialog.onclose = () => {
    stop();
    window.removeEventListener("pagehide", leave);
    dialog.remove();
  };
  dialog.showModal();

  async function start(test) {
    if (session) return;
    if (native()) return connectNative();
    let s;
    try {
      const url = remote() ? voiceEndpoint(get("url").value) : null;
      const context = new AudioContext();
      clip = null;
      get("progress").textContent = "";
      s = session = {
        context,
        turn: 0,
        sources: new Set(),
        chunks: [],
      };
      beginMetrics(s);
      const current = () => session === s;
      const safe =
        (fn) =>
        (...args) => {
          if (!current()) return;
          try {
            fn(...args);
          } catch (e) {
            stop(e.message);
          }
        };
      const gate = speechGate(+get("pause").value);
      const [language, locale] = presets[+get("lang").value];
      const noise = +get("noise").value;
      const rate = test ? 16000 : context.sampleRate;
      get("count").textContent = "0";
      get("first").textContent = "—";
      get("actual").value = get("reply").textContent = "";
      score();
      controls();
      say("Starting audio…");
      s.limit = setTimeout(
        safe(() => stop("Session ended after five minutes.")),
        300000,
      );
      await context.resume();
      if (!current()) return;
      function send(type, fields = {}) {
        if (!s.socket) return;
        if (s.socket.readyState !== 1 || s.socket.bufferedAmount > 1048576)
          throw Error("Connection interrupted or too slow.");
        s.socket.send(JSON.stringify({ type, turn: s.turn, ...fields }));
      }
      function finish() {
        if (!s.ended || s.sources.size) return;
        s.pending = false;
        controls();
        if (test) stop("Tone finished.");
        else say("Listening…");
      }
      function interrupt(kind) {
        if (!s.pending) return;
        send("cancel");
        s.pending = false;
        clearTimeout(s.replyTimeout);
        clearTimeout(s.playTimer);
        for (const source of s.sources) {
          source.onended = null;
          source.stop();
        }
        s.sources.clear();
        s.metrics.interrupt(kind);
        showMetrics();
        controls();
        if (test) stop("Tone interrupted.");
        else say("Interrupted. Listening…");
      }
      get("cut").onclick = safe(() => interrupt("manual"));

      function receive(msg) {
        if (msg.turn !== s.turn || !s.pending || s.ended) return;
        if (msg.type === "audio") {
          const samples = decodePcm(msg.data);
          if (s.heard) s.metrics.gap((context.currentTime - s.next) * 1000);
          if (!s.heard) {
            s.metrics.first(performance.now() - s.committed);
            get("first").textContent =
              Math.round(performance.now() - s.committed) + " ms";
            say("Playing response…");
            s.heard = true;
          }
          const buffer = context.createBuffer(1, samples.length, rate);
          buffer.copyToChannel(samples, 0);
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(context.destination);
          s.next = Math.max(context.currentTime, s.next);
          if (s.next - context.currentTime > 32)
            throw Error("Response audio buffer exceeded 32 seconds.");
          s.sources.add(source);
          source.onended = safe(() => {
            s.sources.delete(source);
            finish();
          });
          source.start(s.next);
          s.next += buffer.duration;
        } else if (msg.type === "transcript" || msg.type === "reply") {
          if (typeof msg.text !== "string" || msg.text.length > 5000)
            throw Error("Invalid transcript or reply.");
          if (msg.type === "transcript") {
            get("actual").value = msg.text;
            score(true);
          } else get("reply").textContent = "Agent · " + msg.text;
        } else if (msg.type === "done") {
          clearTimeout(s.replyTimeout);
          s.ended = true;
          finish();
        } else throw Error("Unsupported agent event. See VOICE.md.");
      }

      function process(samples) {
        const result = gate(samples, rate);
        s.metrics.frame((samples.length / rate) * 1000, result.quietMs > 0);
        get("level").value = Math.min(1, result.rms * 6);
        if (result.start) {
          interrupt("speech");
          s.turn++;
          s.chunks = [];
          get("first").textContent = "—";
          get("actual").value = get("reply").textContent = "";
          score();
          say(
            test ? "Generating test tone…" : "Voice detected. Pause to finish.",
          );
        }
        if (!result.active) {
          if (
            !s.pending &&
            result.quietMs >= 3000 &&
            get("status").textContent !== "Silence detected. Speak to start."
          )
            say("Silence detected. Speak to start.");
          return;
        }
        const data = encodePcm(samples, noise);
        if (url) send("audio", { data });
        else s.chunks.push(data);
        if (!result.commit) return;
        if (!url && !test) clip = voiceWav(s.chunks, rate);
        clearInterval(s.timer);
        s.pending = true;
        s.ended = s.heard = false;
        s.committed = performance.now();
        s.next = 0;
        controls();
        say("Waiting for response…");
        send("commit");
        s.replyTimeout = setTimeout(
          safe(() => stop("Agent response timed out.")),
          60000,
        );
        if (!url) {
          s.playTimer = setTimeout(
            safe(() => {
              for (const data of s.chunks)
                receive({ type: "audio", turn: s.turn, data });
              receive({ type: "done", turn: s.turn });
            }),
            150,
          );
        }
      }
      function capture() {
        send("start", {
          language,
          locale,
          sampleRate: rate,
          format: "pcm_s16le",
          channels: 1,
        });
        if (test) {
          let frame = 0;
          s.timer = setInterval(
            safe(() => {
              const samples = new Float32Array(320);
              if (frame < 18)
                for (let i = 0; i < 320; i++)
                  samples[i] =
                    0.09 *
                    Math.sin((2 * Math.PI * (frame * 320 + i) * 440) / rate);
              frame++;
              process(samples);
            }),
            20,
          );
          return;
        }
        say("Listening…");
        const source = context.createMediaStreamSource(s.stream);
        // A silent output keeps this graph running without monitoring the live microphone.
        source.connect(s.node);
        s.node.connect(context.destination);
      }
      if (!test) {
        say("Waiting for microphone permission…");
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, channelCount: 1 },
        });
        if (!current()) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        s.stream = stream;
        s.node = await microphoneNode(context, safe(process));
        if (!current()) return;
        stream.getAudioTracks()[0].onended = safe(() =>
          stop("Microphone disconnected."),
        );
      }
      if (!url) capture();
      else {
        say("Connecting to agent…");
        const ws = (s.socket = new WebSocket(url));
        s.replyTimeout = setTimeout(
          safe(() => stop("Connection timed out.")),
          12000,
        );
        ws.onopen = safe(() => {
          clearTimeout(s.replyTimeout);
          capture();
        });
        ws.onmessage = safe((event) => {
          if (typeof event.data !== "string" || event.data.length > 70000)
            throw Error("Expected a short JSON message.");
          receive(JSON.parse(event.data));
        });
        ws.onclose = ws.onerror = safe(() =>
          stop("Agent disconnected. Check its URL and protocol."),
        );
      }
    } catch (e) {
      if (!s || session === s) stop(e.message);
    }
  }
  get("start").onclick = () => start(false);
  get("test").onclick = () => start(true);
}
