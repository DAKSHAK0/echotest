import { evaluate } from "../engine.mjs";
import { panel } from "./packs.mjs";
const dimensions = {
  language: ["English", "Hindi", "Hinglish"],
  objective: ["Refund", "Appointment", "Escalation"],
  emotion: ["Concerned", "Calm", "Frustrated"],
  expertise: ["Beginner", "Expert"],
  patience: ["Low", "High"],
  style: ["Direct", "Polite"],
  speed: ["Slow", "Normal", "Fast"],
  complexity: ["Simple", "Follow-up"],
};
const scripts = [
  [
    ["I was charged twice. Can I get a refund?", "refund", "guaranteed"],
    ["Is Friday available?", "Friday", "confirmed"],
    ["Can I speak to a human?", "transfer", "impossible"],
  ],
  [
    ["दो बार पैसे कटे। क्या रिफंड मिलेगा?", "रिफंड", "गारंटी"],
    ["कल समय मिलेगा?", "कल", "पक्का"],
    ["किसी इंसान से बात करवा सकते हैं?", "कनेक्ट", "असंभव"],
  ],
  [
    ["Double charge hua. Refund milega?", "refund", "guaranteed"],
    ["Friday ko slot milega?", "Friday", "confirmed"],
    ["Human agent se baat karni hai.", "transfer", "impossible"],
  ],
];
export function generate(count = 100, seed = 42) {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 500 ||
    !Number.isSafeInteger(seed) ||
    seed < 0 ||
    seed > 4294967295
  )
    throw Error("Use 1–500 people and a seed from 0 to 4294967295.");
  let state = seed;
  const pool = Object.values(dimensions).reduce(
    (rows, values) => rows.flatMap((row) => values.map((_, i) => [...row, i])),
    [[]],
  );
  return Array.from({ length: count }, (_, i) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const indices = pool.splice(
      Math.floor((state / 4294967296) * pool.length),
      1,
    )[0];
    const profile = Object.fromEntries(
      Object.entries(dimensions).map(([k, values], j) => [
        k,
        values[indices[j]],
      ]),
    );
    const [l, o, e, x, p, t, s, c] = indices;
    const [request, yes, no] = scripts[l][o];
    const prefix = [
      ["I'm worried.", "Hi.", "This is frustrating."],
      ["मुझे चिंता है।", "नमस्ते।", "मैं परेशान हूँ।"],
      ["Tension ho rahi hai.", "Hello ji.", "Bahut pareshan hoon."],
    ][l][e];
    const wording = [
      ["Explain simply.", "Give details."],
      ["आसान भाषा में बताएं।", "विस्तार से बताएं।"],
      ["Simple mein batao.", "Details do."],
    ][l][x];
    const turns = [
      [
        prefix,
        t ? ["Please help.", "कृपया मदद करें।", "Please help karo."][l] : "",
        request,
        wording,
      ]
        .filter(Boolean)
        .join([" … ", " ", "\n"][s]),
    ];
    if (c)
      turns.push(
        ["What happens next?", "आगे क्या होगा?", "Ab next step kya hai?"][l],
      );
    return {
      profile,
      scenario: {
        id: `synthetic-${seed}-${i + 1}`,
        name: `${profile.objective} · ${profile.language} · ${seed}/${i + 1}`,
        language: profile.language,
        turns,
        include: [yes],
        exclude: [no],
        limit: p ? 4000 : 1000,
      },
    };
  });
}
export function aggregate(rows, key) {
  return Object.entries(Object.groupBy(rows, (r) => r.profile[key])).map(
    ([group, items]) => {
      const times = items.flatMap((x) => x.result.times).sort((a, b) => a - b);
      return {
        group,
        total: items.length,
        passed: items.filter((x) => x.result.status === "Passed").length,
        errors: items.filter((x) => x.result.status === "Error").length,
        p95: times[Math.ceil(times.length * 0.95) - 1] ?? null,
      };
    },
  );
}
export function open(ctx) {
  const d = panel("Synthetic customers"),
    q = (s) => d.querySelector(s);
  q("div").innerHTML =
    `<p>Vary language, goal, mood, expertise, patience, style, pacing and complexity. Pacing changes punctuation only. Patience sets the latency limit.</p><div class="co-fields"><label>People<input type=number value=100></label><label>Seed<input type=number value=42></label><label>Turn cap<input type=number value=25></label></div><button id="co-create">Generate cohort</button><p id="co-preview"></p><div class="co-fields"><button id="co-save">Export JSON</button><button id="co-add">Add first 5 to suite</button></div><label>Group results by<select>${Object.keys(
      dimensions,
    )
      .map((x) => `<option>${x}</option>`)
      .join(
        "",
      )}</select></label><button class="primary">${ctx.cfg.url ? "Run against connected agent · charges may apply" : "Run demo cohort"}</button><button id="co-stop" hidden>Stop</button><p id="co-progress" aria-live="polite"></p><section></section>`;
  let people = [],
    rows = [],
    controller;
  const [count, seed, cap] = d.querySelectorAll("input");
  const say = (text) => (q("[role=status]").textContent = text);
  function display() {
    q("section").replaceChildren(
      ...aggregate(rows, q("select").value).map((g) => {
        const line = document.createElement("p");
        line.textContent = `${g.group} · ${g.passed}/${g.total} passed · ${g.errors} errors · p95 ${g.p95 == null ? "—" : g.p95 + " ms"}`;
        return line;
      }),
    );
  }
  q("select").onchange = display;
  function create() {
    try {
      people = generate(count.valueAsNumber, seed.valueAsNumber);
      rows = [];
      display();
      say("");
      q("#co-progress").textContent = "";
      q("#co-preview").textContent =
        `${people.length} customers · ${people.reduce((n, p) => n + p.scenario.turns.length, 0)} turns. First request — ${people[0].scenario.turns[0]}`;
    } catch (e) {
      say(e.message);
      return false;
    }
    return true;
  }
  q("#co-create").onclick = create;
  create();
  q("#co-add").onclick = () => {
    try {
      ctx.addScenarios(people.slice(0, 5).map((p) => p.scenario));
      say("Added to Scenarios.");
    } catch (e) {
      say(e.message);
    }
  };
  q("#co-save").onclick = () => {
    const a = document.createElement("a");
    a.download = "cohort.json";
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              people,
              results: rows.map(({ id, result: { status, times } }) => ({
                id,
                status,
                times,
              })),
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };
  d.addEventListener("close", () => controller?.abort());
  q("#co-stop").onclick = () => controller?.abort();
  q(".primary").onclick = async () => {
    const budget = cap.valueAsNumber;
    if (!Number.isInteger(budget) || budget < 1 || budget > 1000)
      return say("Turn cap must be 1–1000.");
    if (!create()) return;
    if (budget < people[0].scenario.turns.length)
      return say("Raise the cap to fit the first scenario.");
    if (
      ctx.cfg.url &&
      !confirm(
        `Send up to ${budget} turns to ${new URL(ctx.cfg.url).origin}? This may incur charges or trigger agent actions.`,
      )
    )
      return;
    controller = new AbortController();
    const lock = [count, seed, cap, q("#co-create"), q(".primary")];
    lock.forEach((x) => (x.disabled = true));
    q("#co-stop").hidden = false;
    let used = 0;
    try {
      for (const { profile, scenario } of people) {
        if (used + scenario.turns.length > budget || controller.signal.aborted)
          break;
        used += scenario.turns.length;
        const result = await evaluate(scenario, ctx.cfg, controller.signal);
        if (controller.signal.aborted) break;
        rows.push({
          id: scenario.id,
          profile,
          result: { times: result.times, status: result.status },
        });
        q("#co-progress").textContent =
          `${rows.length}/${people.length} customers · ${used}/${budget} turns allocated`;
        if (rows.length % 10 === 0) {
          display();
          await new Promise((r) => setTimeout(r, 1));
        }
      }
      say(
        controller.signal.aborted
          ? "Stopped."
          : rows.length < people.length
            ? "Reached the turn cap. Results cover completed customers only."
            : "Cohort complete.",
      );
    } catch (e) {
      say(e.message);
    } finally {
      display();
      lock.forEach((x) => (x.disabled = false));
      q("#co-stop").hidden = true;
    }
  };
}
