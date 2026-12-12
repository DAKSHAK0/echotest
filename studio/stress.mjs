import { evaluate, validate } from "../engine.mjs";
import { voiceWav, encodePcm, wordErrorRate } from "../voice.mjs";

const RATE = 16000;
function random(seed) {
  let x = seed;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 2147483648 - 1;
  };
}
function rms(samples) {
  return Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
}
// Reproducible nonlinguistic vowel-like pulses for checking the signal chain.
export function calibration(seconds = 4) {
  return Float32Array.from({ length: Math.round(RATE * seconds) }, (_, i) => {
    const t = i / RATE,
      phase = t * 2 * Math.PI;
    return (
      0.17 *
      Math.max(0, Math.sin(phase * 2.1)) ** 0.8 *
      (Math.sin(phase * 145) +
        0.65 * Math.sin(phase * 580) +
        0.28 * Math.sin(phase * 1305))
    );
  });
}
export function ambience(profile, length, recording) {
  if (profile === "custom" && !recording?.length)
    throw Error("Choose a background recording.");
  const rand = random(123);
  let low = 0;
  return Float32Array.from({ length }, (_, i) => {
    const t = i / RATE,
      x = t * 2 * Math.PI,
      w = rand();
    low = 0.975 * low + 0.025 * w;
    switch (profile) {
      case "none":
        return 0;
      case "custom":
        return recording[i % recording.length];
      case "traffic":
        return (
          low +
          0.13 * Math.sin(x * 96) * (0.55 + 0.45 * Math.sin(x * 0.6)) +
          (t % 2.3 < 0.13 ? 0.15 * (Math.sin(x * 417) + Math.sin(x * 523)) : 0)
        );
      case "restaurant": {
        let v = 0;
        for (let k = 1; k <= 6; k++) {
          v +=
            Math.sin(x * (125 + 45 * k) + Math.sin(x * (0.2 + k * 0.15)) * 6) *
            Math.max(0, Math.sin(x * (1.5 + k * 0.15) + k));
        }
        return (
          0.09 * v + 0.13 * w + Math.sin(x * 2230) * Math.exp(-70 * (t % 0.77))
        );
      }
      case "white":
        return w;
      default:
        throw Error("Unknown background profile.");
    }
  });
}

// Simulate loss of complete 20 ms audio frames after the mix.
export function impair(
  samples,
  { profile = "traffic", snr = 10, loss = 0, at = 0.5, offset = 0 } = {},
  background,
  interrupt,
) {
  if (
    !samples.length ||
    ![snr, loss, at, offset].every(Number.isFinite) ||
    loss < 0 ||
    loss > 100 ||
    snr < -10 ||
    snr > 40 ||
    at < 0 ||
    at > 1 ||
    offset < 0 ||
    offset > 1
  )
    throw Error("Check audio and impairment settings.");
  const noise = ambience(profile, samples.length, background),
    power = rms(samples),
    base = rms(noise);
  if (!power) throw Error("Input is silent.");
  if (profile !== "none" && !base) throw Error("Background is silent.");
  const gain = base ? power / (base * 10 ** (snr / 20)) : 0;
  if (interrupt?.length && !rms(interrupt))
    throw Error("The second recording is silent.");
  const overlap = interrupt?.length ? power / (rms(interrupt) || 1) : 0;
  const begin = Math.floor(at * samples.length),
    end = begin + Math.round(offset * RATE);
  const rand = random(54);
  let muted = false,
    dropped = 0,
    peak = 0;
  const variant = Float32Array.from(samples, (v, i) => {
    if (i % 320 === 0) muted = (rand() + 1) * 50 < loss;
    if (muted) {
      dropped++;
      return 0;
    }
    const mixed =
      (i >= begin && i < end ? 0 : v) +
      noise[i] * gain +
      (interrupt?.[i - begin] || 0) * overlap;
    peak = Math.max(peak, Math.abs(mixed));
    return mixed;
  });
  if (peak > 0.98)
    for (let i = 0; i < variant.length; i++) variant[i] *= 0.98 / peak;
  return { variant, lostMs: Math.round((dropped / RATE) * 1000) };
}

async function decode(file) {
  if (!file || file.size > 8e6) throw Error("Choose audio under 8 MB.");
  const decoder = new OfflineAudioContext(1, 1, RATE);
  const audio = await decoder.decodeAudioData(await file.arrayBuffer());
  if (audio.duration > 20 || audio.duration < 0.1)
    throw Error("Use a recording between 0.1 and 20 seconds.");
  const ctx = new OfflineAudioContext(1, audio.length, RATE);
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.connect(ctx.destination);
  src.start();
  return (await ctx.startRendering()).getChannelData(0);
}

export async function renderVariant(samples, opts, background, interrupt) {
  const rate = opts.speed;
  if (rate < 0.75 || rate > 1.5 || !Number.isFinite(rate))
    throw Error("Choose a speed from 0.75 to 1.5.");
  const ctx = new OfflineAudioContext(
    1,
    Math.ceil(samples.length / rate),
    RATE,
  );
  const src = ctx.createBufferSource();
  src.buffer = ctx.createBuffer(1, samples.length, RATE);
  src.buffer.copyToChannel(samples, 0);
  src.playbackRate.value = rate;
  let last = src;
  if (opts.phone) {
    for (const [type, hz] of [
      ["highpass", 300],
      ["lowpass", 3400],
    ]) {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      last.connect(filter);
      last = filter;
    }
  }
  last.connect(ctx.destination);
  src.start();
  const rendered = await ctx.startRendering();
  return impair(rendered.getChannelData(0), opts, background, interrupt);
}

export async function audioData(samples) {
  const frames = [];
  for (let i = 0; i < samples.length; i += 8192)
    frames.push(encodePcm(samples.subarray(i, i + 8192)));
  const wav = voiceWav(frames, RATE);
  const bytes = new Uint8Array(await wav.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return "data:audio/wav;base64," + btoa(binary);
}
export function robustness(clean, stress) {
  if (![clean, stress].every((x) => Number.isFinite(x) && x >= 0)) return null;
  return {
    delta: Math.round(1000 * (stress - clean)) / 10,
    score: Math.round(100 * Math.max(0, 1 - Math.max(clean, stress))),
  };
}
export function stressPair(
  { name, language, reference, threshold, params },
  audio,
) {
  if (
    !reference.trim() ||
    !name.trim() ||
    !language.trim() ||
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > 100
  )
    throw Error(
      "Enter a name, language, reference and WER threshold from 0 to 100.",
    );
  return validate(
    ["Clean", "Stressed"].map((tag, i) => ({
      id: "stress-" + name.trim() + "-" + i,
      name: name.trim() + " · " + tag,
      language: language.trim(),
      turns: [reference.trim()],
      include: [],
      exclude: [],
      limit: 30000,
      maxWer: threshold / 100,
      audio: audio[i],
      stress: i ? params : { profile: "clean" },
    })),
  );
}

const markup = `
<header><div><small>Audio testing</small><h2>Voice stress lab</h2></div><button data-v="close">Close</button></header>
<p>Compare a clean recording with the same speech under noisy conditions. Use synthetic sounds to preview the effects offline.</p>
<fieldset>
<div class="sv-grid">
<label>Speech clip · up to 20 s<input type="file" accept="audio/*" data-v="clip"></label>
<label>Background<select data-v="profile"><option value="restaurant">Restaurant · synthetic</option><option value="traffic">Traffic · synthetic</option><option value="white">White noise · synthetic</option><option value="custom">Upload ambience</option><option value="none">None</option></select></label>
<label hidden data-v="upload">Background recording<input type="file" accept="audio/*" data-v="noise"></label>
<label>Signal-to-noise ratio (dB)<input data-v="snr" type="number" min="-10" max="40" value="10"></label>
<label>Playback speed<select data-v="speed"><option value="0.75">0.75× · slow</option><option selected value="1">1× · original</option><option value="1.25">1.25× · fast</option><option value="1.5">1.5× · very fast</option></select></label>
<label>Frame loss (%)<input data-v="loss" type="number" min="0" max="100" value="3"></label>
<label>Interruption<select data-v="inter"><option value="off">None</option><option value="tone">Synthetic sound</option><option value="speaker">Upload second speaker</option><option value="pause">Mute speech for 0.6 s</option></select></label>
<label hidden data-v="position">Start after (% of clip)<input data-v="at" type="number" min="0" max="99" value="45"></label>
<label hidden data-v="speaker">Second speaker · any language<input type="file" accept="audio/*" data-v="other"></label>
</div>
<label><input type="checkbox" data-v="phone"> Limit voice to telephone frequencies</label>
<label><input type="checkbox" data-v="rights"> I have permission to process each recording, including other speakers.</label>
<button class="primary" data-v="render">Render preview</button>
</fieldset>
<p role="status" data-v="message"></p>
<section data-v="preview" hidden>
<div class="sv-grid">${["Clean", "Stressed"].map((s, i) => `<div class="sv-sample"><strong>${s}</strong><canvas width="460" height="72" aria-label="${s} waveform"></canvas><audio controls aria-label="${s} audio"></audio><a download="echotest-${i ? "stress" : "clean"}.wav">Download WAV</a></div>`).join("")}</div>
<p data-v="description"></p>
</section>
<details data-v="demo"><summary>Offline scoring example · synthetic transcripts</summary>
<p>These example transcripts illustrate the scoring formula independently of playback.</p>
<label>Reference<input data-v="refDemo" value="Meri Friday ki booking cancel karo"></label>
<div class="sv-grid"><label>Clean transcript<input data-v="cleanDemo" value="Meri Friday ki booking cancel karo"></label><label>Stressed transcript<input data-v="stressDemo" value="Meri ki booking cancel karo"></label></div>
<p data-v="demoScore"></p></details>
<section hidden data-v="compare">
<div class="sv-grid"><label>Test name<input data-v="name" value="Voice stress"></label><label>Language or accent label<input data-v="lang" value="Hinglish"></label></div>
<label>Exact words of the main speaker<textarea data-v="reference" maxlength="5000" rows="2"></textarea></label>
<label>Maximum word error rate (%)<input data-v="max" type="number" value="20" min="0" max="100"></label>
<label><input data-v="store" type="checkbox"> Allow both clips and transcripts in local suites, saved runs and exports.</label>
<label><input data-v="allow" type="checkbox"> Send both clips to <span data-v="target"></span> for two requests that may incur charges.</label>
<div class="sv-buttons"><button data-v="add">Add pair to suite</button><button class="primary" data-v="run">Compare WER</button><button data-v="stop" hidden>Stop</button></div>
<p data-v="result" role="status"></p>
</section>
<p>Robustness = 100 × (1 − worse WER), floored at zero. Higher is better. Overlap measures recognition of the main speaker. Use Voice lab for live cancellation.</p>`;

export function open(ctx) {
  const d = document.createElement("dialog");
  d.className = "sv-lab";
  d.setAttribute("aria-label", "Voice stress lab");
  d.innerHTML = markup;
  document.body.append(d);
  const el = (k) => d.querySelector('[data-v="' + k + '"]'),
    v = (k) => el(k).value,
    number = (k) => el(k).valueAsNumber;
  const status = (m) => (el("message").textContent = m);
  const target = ctx.cfg?.type === "webhook" && ctx.cfg.url;
  el("target").textContent = target
    ? new URL(target).origin
    : "a JSON webhook (configure in Agent settings first)";
  let controller,
    rendered,
    rev = 0;
  function reset() {
    rev++;
    rendered = null;
    el("preview").hidden = el("compare").hidden = true;
    el("allow").checked = el("store").checked = false;
    d.querySelectorAll(".sv-sample a").forEach((a) =>
      a.removeAttribute("href"),
    );
    el("result").textContent = "";
    d.querySelectorAll("audio").forEach((a) => {
      a.pause();
      a.removeAttribute("src");
    });
    el("upload").hidden = v("profile") !== "custom";
    el("position").hidden = v("inter") === "off";
    el("speaker").hidden = v("inter") !== "speaker";
    status("Render to update both clips.");
  }
  d.querySelector("fieldset").oninput = (e) => {
    if (e.target.type === "file") el("rights").checked = false;
    reset();
  };
  el("render").onclick = async () => {
    reset();
    const version = rev;
    const clip = el("clip").files[0],
      other = v("inter") === "speaker",
      custom = v("profile") === "custom";
    const params = {
      profile: v("profile"),
      snr: number("snr"),
      loss: number("loss"),
      speed: +v("speed"),
      phone: el("phone").checked,
      interruption: v("inter"),
      at: number("at") / 100,
      offset: v("inter") === "pause" ? 0.6 : 0,
    };
    try {
      if ((clip || other || custom) && !el("rights").checked)
        throw Error("Confirm permission for every recording.");
      if (!globalThis.OfflineAudioContext)
        throw Error("Open this lab in a browser with Web Audio support.");
      status("Rendering locally…");
      const [clean, bg, overlay] = await Promise.all([
        clip ? decode(clip) : calibration(),
        custom ? decode(el("noise").files[0]) : null,
        other
          ? decode(el("other").files[0])
          : v("inter") === "tone"
            ? calibration(0.6)
            : null,
      ]);
      const { variant, lostMs } = await renderVariant(
        clean,
        params,
        bg,
        overlay,
      );
      const samples = [clean, variant],
        audio = await Promise.all(samples.map(audioData));
      if (version !== rev || !d.open) return;
      rendered = { params, audio };
      el("preview").hidden = false;
      el("compare").hidden = !clip;
      d.querySelectorAll(".sv-sample").forEach((panel, j) => {
        panel.querySelector("audio").src = panel.querySelector("a").href =
          audio[j];
        const c = panel.querySelector("canvas"),
          g = c.getContext("2d"),
          a = samples[j];
        g.fillStyle = j ? "#007c71" : "#46678d";
        for (let i = 0; i < c.width; i++) {
          const slice = a.subarray(
            (i * a.length) / c.width,
            ((i + 1) * a.length) / c.width,
          );
          const h = Math.max(1, Math.min(36, rms(slice) * 100));
          g.fillRect(i, 36 - h, 1, h * 2);
        }
      });
      status(
        clip
          ? "Ready. Listen before testing."
          : "Synthetic calibration pulses · no spoken words. Upload speech to test an agent.",
      );
      el("description").textContent =
        "16 kHz mono · " +
        (clean.length / RATE).toFixed(2) +
        " s → " +
        (variant.length / RATE).toFixed(2) +
        " s · " +
        lostMs +
        " ms muted by frame loss.";
    } catch (e) {
      if (version === rev) status(e.message);
    }
  };
  function score(clean, stress) {
    const m = robustness(clean, stress);
    return m
      ? "Clean " +
          (clean * 100).toFixed(1) +
          "% · stressed " +
          (stress * 100).toFixed(1) +
          "% · change " +
          (m.delta > 0 ? "+" : "") +
          m.delta +
          " pp · robustness " +
          m.score +
          "/100"
      : "WER unavailable";
  }
  el("demo").oninput = () => {
    try {
      el("demoScore").textContent = v("refDemo").trim()
        ? score(
            ...["cleanDemo", "stressDemo"].map((k) =>
              wordErrorRate(v("refDemo"), v(k)),
            ),
          )
        : "Enter a reference.";
    } catch (e) {
      el("demoScore").textContent = e.message;
    }
  };
  el("demo").oninput();
  const result = (m) => (el("result").textContent = m);
  function pair() {
    if (!el("store").checked)
      throw Error("Confirm local storage of clips and transcripts.");
    return stressPair(
      {
        name: v("name"),
        reference: v("reference"),
        language: v("lang"),
        threshold: number("max"),
        params: rendered.params,
      },
      rendered.audio,
    );
  }
  el("add").onclick = () => {
    try {
      ctx.addScenarios(pair());
      result("Added clean and stressed scenarios.");
    } catch (e) {
      result(e.message);
    }
  };
  el("run").onclick = async () => {
    try {
      if (!target)
        throw Error("Set a JSON webhook in Agent settings and reopen the lab.");
      const cases = pair();
      if (!el("allow").checked) throw Error("Confirm sending both clips.");
      controller = new AbortController();
      el("stop").hidden = false;
      d.querySelectorAll(
        "input,select,textarea,button:not([data-v=stop]):not([data-v=close])",
      ).forEach((x) => (x.disabled = true));
      const results = [];
      for (const s of cases) {
        result("Testing " + s.name + "…");
        results.push(await evaluate(s, ctx.cfg, controller.signal));
      }
      controller.signal.throwIfAborted();
      ctx.addRun({
        schemaVersion: 2,
        name: "Stress · " + ctx.cfg.name,
        date: new Date().toISOString(),
        demo: false,
        results,
      });
      result(
        score(...results.map((x) => x.wer)) +
          " · " +
          results.map((x) => x.error || x.status).join(" / "),
      );
    } catch (e) {
      result(controller?.signal.aborted ? "Stopped." : e.message);
    } finally {
      el("stop").hidden = true;
      controller = null;
      d.querySelectorAll("input,select,textarea,button").forEach(
        (x) => (x.disabled = false),
      );
      el("allow").checked = false;
    }
  };
  el("stop").onclick = () => controller?.abort();
  el("close").onclick = () => d.close();
  d.onclose = () => {
    controller?.abort();
    reset();
    d.remove();
  };
  d.showModal();
  el("render").click();
  return d;
}
