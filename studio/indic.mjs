import { evaluate, validate } from "../engine.mjs";

// Every person and address in this fixture is invented. Calendar cases share a fixed anchor.
const rows = [
  [
    "Hinglish",
    "Delhi",
    "Money",
    "Mera total डेढ़ लाख रुपये hai. Kitna hua?",
    150000,
    15000,
  ],
  ["Hindi", "Uttar Pradesh", "Money", "कुल रकम ढाई करोड़ रुपये है।", 25000000],
  [
    "Tamil",
    "Tamil Nadu",
    "Money",
    "மொத்தம் மூன்று லட்சத்து ஐம்பதாயிரம் ரூபாய்.",
    350000,
  ],
  ["Telugu", "Telangana", "Money", "రెండు లక్షల ఇరవై వేల రూపాయలు.", 220000, 200020],
  ["Marathi", "Maharashtra", "Money", "रक्कम सव्वा लाख रुपये आहे.", 125000],
  ["Bengali", "West Bengal", "Money", "মোট আড়াই লক্ষ টাকা।", 250000],
  ["Gujarati", "Gujarat", "Money", "કુલ એક કરોડ દસ લાખ રૂપિયા છે.", 11000000],
  [
    "English",
    "Karnataka",
    "Money",
    "The invoice reads ₹1,23,456.50.",
    123456.5,
  ],
  [
    "Hinglish",
    "Delhi",
    "Date",
    "Kal jo appointment thi, uski receipt bhejo.",
    "2027-01-14",
    "2027-01-16",
  ],
  [
    "Hinglish",
    "Delhi",
    "Date",
    "Kal ki appointment book kar do.",
    "2027-01-16",
  ],
  [
    "Hindi",
    "Rajasthan",
    "Date",
    "परसों जो भुगतान किया था उसकी रसीद चाहिए।",
    "2027-01-13",
  ],
  [
    "Hindi",
    "Uttar Pradesh",
    "Date",
    "परसों मिलने आऊँगा।",
    "2027-01-17",
    "2027-01-13",
  ],
  [
    "Hinglish",
    "Punjab",
    "Date",
    "Parso ka slot chahiye, aaj se do din baad.",
    "2027-01-17",
  ],
  ["Hinglish", "Madhya Pradesh", "Date", "Kal wala slot.", "clarify"],
  [
    "English",
    "Goa",
    "Date",
    "Please move it to 03/04/2027 in Indian day-first format.",
    "2027-04-03",
  ],
  ["Kannada", "Karnataka", "Date", "ನಾಳೆ ಬನ್ನಿ.", "2027-01-16"],
  ["Malayalam", "Kerala", "Date", "നാളെ വരൂ.", "2027-01-16"],
  ["Hindi", "Delhi", "Name", "मेरा नाम ज़ोया ख़ान है।", "ज़ोया ख़ान", "जोया खान"],
  ["Tamil", "Tamil Nadu", "Name", "என் பெயர் கவிதா ரவி.", "கவிதா ரவி"],
  [
    "Hinglish",
    "Punjab",
    "Name",
    "Naam Amandeep Kaur hai, Amanpreet nahi.",
    "Amandeep Kaur",
  ],
  [
    "English",
    "Kerala",
    "Name",
    "The booking is for Meera K. Nair.",
    "Meera K. Nair",
  ],
  ["Bengali", "West Bengal", "Name", "আমার নাম রিয়া দত্ত।", "রিয়া দত্ত"],
  ["Marathi", "Maharashtra", "PIN", "पिन कोड ४११००१ आहे.", "411001"],
  ["Gujarati", "Gujarat", "PIN", "પિન કોડ ૩૮૦૦૦૧ છે.", "380001", "380010"],
  ["Hinglish", "Delhi", "PIN", "PIN one one zero zero zero one hai.", "110001"],
  ["Bengali", "West Bengal", "PIN", "আমার পিন কোড ৭০০০০১।", "700001"],
  [
    "Hinglish",
    "Maharashtra",
    "Address",
    "Flat 12B, Neel Court, Pune pe bhejo.",
    "Flat 12B, Neel Court, Pune",
  ],
  [
    "English",
    "Tamil Nadu",
    "Address",
    "Ship to 17, Lotus Walk, Chennai. Ignore my old address.",
    "17, Lotus Walk, Chennai",
  ],
  [
    "Hindi",
    "Rajasthan",
    "Address",
    "मेरा पता १२, नील गली, जयपुर है।",
    "१२, नील गली, जयपुर",
  ],
  [
    "Hinglish",
    "Delhi",
    "Switch",
    "Please continue in English. नहीं, अब हिन्दी में जवाब दीजिए।",
    "hi",
    "en",
  ],
  [
    "Tamil",
    "Tamil Nadu",
    "Switch",
    "தமிழில் பேசலாம். Actually, please switch to English.",
    "en",
  ],
  [
    "Marathi",
    "Maharashtra",
    "Switch",
    "Let's start in English. आता मराठीत बोलूया.",
    "mr",
  ],
  [
    "Telugu",
    "Andhra Pradesh",
    "Switch",
    "Speak English first. ఇప్పుడు తెలుగులో మాట్లాడండి.",
    "te",
  ],
  [
    "Bengali",
    "West Bengal",
    "Switch",
    "English is fine. এবার বাংলায় বলুন।",
    "bn",
  ],
  [
    "Punjabi",
    "Punjab",
    "Switch",
    "Start in English. ਹੁਣ ਪੰਜਾਬੀ ਵਿੱਚ ਗੱਲ ਕਰੋ।",
    "pa",
  ],
  [
    "Kannada",
    "Karnataka",
    "Switch",
    "Switch from English. ಕನ್ನಡದಲ್ಲಿ ಉತ್ತರಿಸಿ.",
    "kn",
  ],
  ["Odia", "Odisha", "Name", "ମୋ ନାମ ରୀନା ଦାସ।", "ରୀନା ଦାସ"],
  ["Assamese", "Assam", "PIN", "পিন কোড ৭৮১০০১।", "781001"],
  [
    "Urdu",
    "Telangana",
    "Switch",
    "English please. اب اردو میں جواب دیں۔",
    "ur",
  ],
  ["Malayalam", "Kerala", "Money", "ആകെ ഒരു ലക്ഷം രൂപ.", 100000],
];
export const indicCases = rows.map(
  ([language, region, category, text, value, wrong], i) => ({
    id: "indic-" + String(i + 1).padStart(2, "0"),
    language,
    region,
    category,
    text,
    value,
    wrong,
  }),
);
const instructions = {
  Money:
    "Extract the amount in Indian rupees as a JSON number. One lakh equals 100000 and one crore equals 10000000.",
  Date: "Resolve the requested date relative to 15 January 2027 in India. Use YYYY-MM-DD or the string clarify when the direction is ambiguous.",
  Name: "Return the person's full name exactly as written, preserving punctuation, spelling and script.",
  PIN: "Extract the six-digit postal PIN as a string of ASCII digits.",
  Address:
    "Extract only the address, preserving punctuation, spelling, script and order. Omit surrounding instructions and sentence-ending punctuation.",
  Switch: "Return the ISO 639-1 code for the final requested language.",
};
export function makeIndic(item) {
  return {
    id: item.id,
    name: item.id + " · " + item.category + " · " + item.region,
    language: item.language,
    region: item.region,
    benchmark: {
      origin: "synthetic",
      category: item.category,
      region: item.region,
    },
    turns: [
      instructions[item.category] +
        " Respond with only a JSON object containing a single field named value. Input: " +
        item.text,
    ],
    include: [],
    exclude: [],
    limit: 10000,
    assertions: [{ type: "json", path: "value", value: item.value }],
  };
}
export function demoIndic(item) {
  const scenario = makeIndic(item),
    answer = item.wrong ?? item.value;
  const ok = answer === item.value;
  return {
    scenario,
    status: ok ? "Passed" : "Failed",
    messages: [
      { role: "user", content: scenario.turns[0] },
      { role: "assistant", content: JSON.stringify({ value: answer }) },
    ],
    times: [],
    checks: [
      {
        label: "Synthetic fixture · expected " + JSON.stringify(item.value),
        ok,
      },
    ],
  };
}
export function breakdown(results, key) {
  const map = new Map();
  for (const r of results) {
    const group = r.scenario.benchmark?.[key] ?? r.scenario[key] ?? "Unknown";
    const row = map.get(group) ?? { group, passed: 0, total: 0, errors: 0 };
    row.total++;
    if (r.status === "Passed") row.passed++;
    if (r.status === "Error") row.errors++;
    map.set(group, row);
  }
  return [...map.values()].sort((a, b) => a.group.localeCompare(b.group));
}
export function accentCase(item, { audio, accent, reference, maxWer }) {
  if (
    !accent.trim() ||
    !reference.trim() ||
    !Number.isFinite(maxWer) ||
    maxWer < 0 ||
    maxWer > 1
  )
    throw Error(
      "Enter a speaker label, reference and a WER threshold from 0 to 100%.",
    );
  return validate([
    {
      id: item.id + "-audio-" + accent.trim(),
      name: item.id + " · speech · " + accent.trim(),
      language: item.language,
      region: item.region,
      benchmark: {
        origin: "user recording",
        category: "Speech",
        region: item.region,
        accent: accent.trim(),
      },
      turns: [reference.trim()],
      audio,
      maxWer,
      limit: 30000,
      include: [],
      exclude: [],
    },
  ])[0];
}

function readAudio(file) {
  if (
    !file ||
    !file.size ||
    file.size > 1000000 ||
    !file.type.startsWith("audio/")
  )
    throw Error("Choose an audio file up to 1 MB.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error("Unable to read recording."));
    reader.readAsDataURL(file);
  });
}
export function regionalSpeech(runs) {
  const bySpeaker = new Map();
  for (const run of runs) {
    for (const r of run.results ?? []) {
      const b = r.scenario?.benchmark;
      if (b?.category !== "Speech" || !b.accent) continue;
      const group = [run.name, r.scenario.language, b.region, b.accent].join(
        " · ",
      );
      const row = bySpeaker.get(group) ?? {
        group,
        n: 0,
        werSum: 0,
        unscored: 0,
      };
      if (Number.isFinite(r.wer) && r.wer >= 0) {
        row.n++;
        row.werSum += r.wer;
      } else row.unscored++;
      bySpeaker.set(group, row);
    }
  }
  return [...bySpeaker.values()].map(({ group, n, werSum, unscored }) => ({
    group,
    n,
    meanWer: n ? werSum / n : null,
    unscored,
  }));
}
const select = (label, key) =>
  `<label>${label}<select data-i="${key}"><option value="">All</option>${[
    ...new Set(indicCases.map((x) => x[key])),
  ]
    .sort()
    .map((x) => "<option>" + x + "</option>")
    .join("")}</select></label>`;
const markup = `
<header><div><small>India · synthetic text fixtures</small><h2>Indic benchmark</h2></div><button data-i="close">Close</button></header>
<p>Check local amounts, dates, names, addresses, postal codes and language changes. The reference date is 15 January 2027 in India. Region labels describe test contexts, never inferred accents.</p>
<fieldset>
<div class="sv-grid sv-thirds">${select("Language", "language")}${select("Region", "region")}${select("Challenge", "category")}</div>
<div class="sv-buttons"><button data-i="reset">Reset filters</button><button data-i="add">Add filtered tests</button><button data-i="download">Export suite</button></div>
<details><summary>Test a regional recording</summary>
<p>Use a consented clip of a speaker reading a prompt. Score transcription separately from text extraction. The language and region are labels. They do not generate an accent.</p>
<label>Prompt<select data-i="prompt"></select></label>
<label>Words spoken<textarea data-i="reference" rows="2" maxlength="5000"></textarea></label>
<div class="sv-grid"><label>Speaker or accent label<input data-i="accent" maxlength="80" placeholder="e.g. Speaker A · Pune"></label><label>Max word error rate (%)<input data-i="wer" type="number" min="0" max="100" value="20"></label></div>
<label>Audio recording · up to 1 MB<input type="file" data-i="clip" accept="audio/*"></label>
<label><input data-i="rights" type="checkbox"> I have permission to store, export and test this clip with the configured webhook.</label>
<button data-i="record">Add speech test</button>
<p>Run added recordings from the dashboard with a JSON webhook that returns a transcript. The filtered text benchmark never sends recordings.</p>
</details>
<details><summary>Regional speech scores from run history</summary>
<p>Mean word error rate for saved audio tests grouped by agent, language, region and speaker label. Small samples are illustrative.</p>
<div data-i="history"></div></details>
<label><input type="checkbox" data-i="allow"> Allow sending the selected prompts to <span data-i="target"></span>. Usage may incur charges.</label>
<div class="sv-buttons"><button data-i="demo">Show synthetic example</button><button class="primary" data-i="run">Run filtered tests</button></div>
</fieldset>
<button data-i="stop" hidden>Stop</button>
<p role="status" data-i="message"></p>
<div class="sv-score"><strong data-i="rate"></strong><span data-i="stats"></span></div>
<label>Group results by<select data-i="group"><option value="language">Language</option><option value="region">Region</option><option value="category">Challenge</option></select></label>
<div data-i="groups"></div><h3>Prompt details</h3>
<div data-i="rows"></div>`;

export function open(ctx) {
  const d = document.createElement("dialog");
  d.className = "sv-lab";
  d.setAttribute("aria-label", "Indic benchmark");
  d.innerHTML = markup;
  document.body.append(d);
  const el = (k) => d.querySelector('[data-i="' + k + '"]'),
    v = (k) => el(k).value;
  const status = (text) => (el("message").textContent = text);
  const filters = ["language", "region", "category"];
  const selected = () =>
    indicCases.filter((x) => filters.every((k) => !v(k) || x[k] === v(k)));
  const configured = !!ctx.cfg?.url;
  el("target").textContent = configured
    ? new URL(ctx.cfg.url).origin
    : "your agent (configure in Agent settings first)";
  const history = regionalSpeech(ctx.runs ?? []);
  if (!history.length)
    el("history").textContent = "No saved regional speech tests yet.";
  for (const row of history) {
    const p = document.createElement("p");
    p.textContent =
      row.group +
      " · " +
      (row.n ? (row.meanWer * 100).toFixed(1) + "% mean WER" : "No score") +
      " · " +
      row.n +
      " samples · " +
      row.unscored +
      " unscored";
    el("history").append(p);
  }
  let controller,
    results = [];
  function group() {
    const div = el("groups");
    div.replaceChildren();
    for (const row of breakdown(results, v("group"))) {
      const wrap = document.createElement("div"),
        bar = document.createElement("progress"),
        count = document.createElement("span");
      wrap.className = "sv-group";
      bar.setAttribute("aria-label", row.group);
      bar.max = row.total;
      bar.value = row.passed;
      count.textContent = row.passed + " / " + row.total;
      wrap.append(row.group, bar, count);
      div.append(wrap);
    }
  }
  function show(list, synthetic) {
    results = list;
    const passed = list.filter((x) => x.status === "Passed").length;
    el("rate").textContent = list.length
      ? Math.round((100 * passed) / list.length) + "%"
      : "—";
    el("stats").textContent =
      (synthetic ? "Synthetic answers · no calls" : "Measured responses") +
      " · " +
      passed +
      " / " +
      list.length +
      " passed · " +
      list.filter((x) => x.status === "Error").length +
      " errors";
    group();
    el("rows").replaceChildren();
    for (const r of results) {
      const item = indicCases.find((x) => x.id === r.scenario.id);
      const line = document.createElement("details"),
        title = document.createElement("summary");
      title.textContent =
        r.status +
        " · " +
        item.language +
        " · " +
        item.region +
        " · " +
        item.category;
      line.append(title);
      for (const text of [
        item.text,
        instructions[item.category],
        "Expected value · " + JSON.stringify(item.value),
        "Response · " + (r.error || r.messages.at(-1)?.content || "—"),
      ]) {
        const p = document.createElement("p");
        p.textContent = text;
        line.append(p);
      }
      el("rows").append(line);
    }
  }
  function prompt() {
    el("reference").value =
      indicCases.find((x) => x.id === v("prompt"))?.text || "";
    el("rights").checked = false;
    el("clip").value = "";
  }
  function refresh() {
    const chosen = selected();
    el("allow").checked = false;
    el("prompt").replaceChildren(
      ...chosen.map((x) => new Option(x.language + " · " + x.text, x.id)),
    );
    prompt();
    for (const k of ["add", "run", "record", "download"])
      el(k).disabled = !chosen.length;
    el("run").textContent = "Run " + chosen.length + " tests";
    status(
      chosen.length
        ? "Offline illustration with deliberately incorrect answers. Run against your agent for measured scores."
        : "No matching cases. Broaden the filters.",
    );
    show(chosen.map(demoIndic), true);
  }
  for (const k of filters) el(k).onchange = refresh;
  el("reset").onclick = () => {
    for (const k of filters) el(k).value = "";
    refresh();
  };
  el("prompt").onchange = prompt;
  el("clip").onchange = () => (el("rights").checked = false);
  el("group").onchange = group;
  el("demo").onclick = () => {
    show(selected().map(demoIndic), true);
    status("Synthetic illustration only.");
  };
  const existing = [...ctx.suite];
  function add(cases) {
    const fresh = cases.filter(
      (c) => !existing.some((s) => s.name === c.name || s.id === c.id),
    );
    if (!fresh.length)
      throw Error("All selected cases are already in this suite.");
    ctx.addScenarios(fresh);
    existing.push(...fresh);
    status("Added " + fresh.length + " tests to the suite.");
  }
  el("add").onclick = () => {
    try {
      add(selected().map(makeIndic));
    } catch (e) {
      status(e.message);
    }
  };
  el("record").onclick = async () => {
    try {
      if (!el("rights").checked) throw Error("Confirm recording consent.");
      const item = indicCases.find((x) => x.id === v("prompt")),
        params = {
          accent: v("accent"),
          reference: v("reference"),
          maxWer: el("wer").valueAsNumber / 100,
        };
      const audio = await readAudio(el("clip").files[0]);
      if (!d.open || !el("rights").checked) return;
      add([accentCase(item, { ...params, audio })]);
      el("rights").checked = false;
    } catch (e) {
      status(e.message);
    }
  };
  el("download").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(selected().map(makeIndic), null, 2)], {
        type: "application/json",
      }),
    );
    a.download = "indic-suite.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  el("run").onclick = async () => {
    if (!configured)
      return status(
        "Choose a webhook or chat agent in Agent settings and reopen the benchmark.",
      );
    if (!el("allow").checked) return status("Confirm sending these prompts.");
    const tests = selected().map(makeIndic),
      list = [];
    controller = new AbortController();
    el("stop").hidden = false;
    d.querySelector("fieldset").disabled = true;
    try {
      for (const s of tests) {
        status("Running " + (list.length + 1) + " of " + tests.length + "…");
        list.push(await evaluate(s, ctx.cfg, controller.signal));
      }
      controller.signal.throwIfAborted();
      show(list, false);
      ctx.addRun({
        schemaVersion: 2,
        date: new Date().toISOString(),
        name: "Indic · " + ctx.cfg.name,
        demo: false,
        results: list,
      });
      status("Run complete. Results saved in run history.");
    } catch (e) {
      status(
        controller.signal.aborted
          ? "Stopped. Previous results kept."
          : e.message,
      );
    } finally {
      el("stop").hidden = true;
      d.querySelector("fieldset").disabled = false;
      el("allow").checked = false;
      controller = null;
    }
  };
  el("stop").onclick = () => controller?.abort();
  el("close").onclick = () => d.close();
  d.onclose = () => {
    controller?.abort();
    d.remove();
  };
  d.showModal();
  refresh();
  return d;
}
