import { endpoint, evaluate, validate } from "../engine.mjs";

export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
export const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export function dialog(name, description) {
  const d = document.createElement("dialog");
  d.className = "et-builder";
  d.setAttribute("aria-label", name);
  d.innerHTML = `<div class="eb-line"><h2>${escape(name)}</h2><button data-eb="close">Close</button></div><p>${escape(description)}</p><div class="eb-body"></div><p class="eb-note" role="status"></p><div class="eb-results"></div>`;
  document.body.append(d);
  d.querySelector("[data-eb=close]").onclick = () => d.close();
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}

// Connected runs send only the observed conversation and optional scope metadata.
export async function request(cfg, messages, signal, scope = {}) {
  const chat = cfg.type === "chat";
  const start = performance.now();
  const res = await fetch(endpoint(cfg.url), {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      ...(cfg.key ? { Authorization: "Bearer " + cfg.key } : {}),
    },
    body: JSON.stringify(
      chat ? { model: cfg.model, messages } : { ...scope, messages },
    ),
    signal: AbortSignal.any([
      AbortSignal.timeout(60000),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!res.ok) {
    res.body?.cancel().catch(() => {});
    throw Error("Agent returned HTTP " + res.status);
  }
  const reader = res.body?.getReader();
  if (!reader) throw Error("Empty agent response.");
  const decoder = new TextDecoder();
  let body = "",
    bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((bytes += value.byteLength) > 1048576) {
      await reader.cancel();
      throw Error("Response exceeds 1 MiB.");
    }
    body += decoder.decode(value, { stream: true });
  }
  let data;
  try {
    data = JSON.parse(body + decoder.decode());
  } catch {
    throw Error("Agent must return JSON.");
  }
  const reply = chat ? data?.choices?.[0]?.message?.content : data?.reply;
  if (typeof reply !== "string" || !reply.trim() || reply.length > 20000)
    throw Error("Expected a nonempty reply up to 20,000 characters.");
  return { reply, ms: Math.round(performance.now() - start) };
}

export const sampleFlow = {
  version: 1,
  name: "Booking fallback",
  steps: [
    {
      id: "ask",
      prompt: "Can I book Tuesday at 10 AM?",
      match: "contains",
      phrase: "name",
      yes: "book",
      no: "human",
    },
    {
      id: "book",
      prompt: "My name is Maya.",
      match: "contains",
      phrase: "confirmed",
      yes: "end",
      no: "end",
    },
    {
      id: "human",
      prompt: "Can I talk to a human?",
      match: "contains",
      phrase: "transfer",
      yes: "end",
      no: "end",
    },
  ],
};
let draft = structuredClone(sampleFlow);
const valid = (v) => typeof v === "string" && v.trim() && v.length <= 500;
export function cleanFlow(flow) {
  if (
    flow?.version !== 1 ||
    !valid(flow.name) ||
    !Array.isArray(flow.steps) ||
    !flow.steps.length ||
    flow.steps.length > 12
  )
    throw Error("Name your flow and use 1–12 steps.");
  const ids = new Set();
  const steps = flow.steps.map((s) => {
    if (
      typeof s?.id !== "string" ||
      !/^[a-zA-Z0-9-]{1,48}$/.test(s.id) ||
      ["end", "next"].includes(s.id) ||
      ids.has(s.id) ||
      !valid(s.prompt) ||
      !valid(s.phrase) ||
      s.phrase.length > 120 ||
      !["contains", "exact"].includes(s.match)
    )
      throw Error("Each step needs a unique ID, prompt and phrase.");
    ids.add(s.id);
    const { id, prompt, phrase, match, yes, no } = s;
    return { id, prompt, phrase, match, yes, no };
  });
  const visiting = new Set(),
    done = new Set();
  function visit(s) {
    if (!s || done.has(s)) return;
    if (visiting.has(s))
      throw Error("Loop detected. Point a branch to another step or End.");
    visiting.add(s);
    for (const dest of [s.yes, s.no]) {
      if (!ids.has(dest) && !["next", "end"].includes(dest))
        throw Error("Unknown branch target.");
      visit(target(steps, s, dest));
    }
    visiting.delete(s);
    done.add(s);
  }
  visit(steps[0]);
  if (done.size !== steps.length)
    throw Error("A step is unreachable. Link it or remove it.");
  return { version: 1, name: flow.name, steps };
}
function target(steps, s, dest) {
  return dest === "next"
    ? steps[steps.indexOf(s) + 1]
    : steps.find((x) => x.id === dest);
}
function literal(phrase) {
  return phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function pathScenario(flow, path) {
  const assertions = path.map(({ s, matched }, i) => {
    const pattern = literal(s.phrase);
    const rule =
      s.match === "exact"
        ? { type: "exact", value: s.phrase }
        : { type: "regex", value: pattern };
    return { ...rule, scope: i + 1, negate: i !== path.length - 1 && !matched };
  });
  const route = path.map((x) => flow.steps.indexOf(x.s) + 1).join(" → ");
  return validate([
    {
      name: flow.name + " · " + route,
      language: "Mixed",
      turns: path.map((x) => x.s.prompt),
      include: [],
      exclude: [],
      limit: 60000,
      assertions,
    },
  ])[0];
}
export async function runFlow(source, cfg = {}, signal) {
  const flow = cleanFlow(source);
  const messages = [],
    times = [],
    path = [];
  let step = flow.steps[0];
  while (step) {
    signal?.throwIfAborted();
    messages.push({ role: "user", content: step.prompt });
    let reply, ms;
    if (cfg.url) ({ reply, ms } = await request(cfg, messages, signal));
    else {
      const demo = await evaluate(
        {
          name: "Demo",
          language: "Mixed",
          turns: [step.prompt],
          include: ["demo"],
          exclude: [],
          limit: 60000,
        },
        {},
        signal,
      );
      reply = demo.messages.at(-1).content;
      ms = demo.times[0];
    }
    messages.push({ role: "assistant", content: reply });
    times.push(ms);
    const matched =
      step.match === "exact"
        ? reply.normalize().trim() === step.phrase.normalize().trim()
        : new RegExp(literal(step.phrase), "iu").test(reply);
    path.push({ s: step, matched });
    step = target(flow.steps, step, matched ? step.yes : step.no);
  }
  const scenario = pathScenario(flow, path);
  const checks = path.map(({ s, matched }, i) => ({
    label:
      "Turn " +
      (i + 1) +
      " · " +
      (matched ? "Matched" : "Missed") +
      " “" +
      s.phrase +
      "”",
    ok: i < path.length - 1 || matched,
  }));
  checks.push({
    label: "Every turn ≤ 60000 ms",
    ok: times.every((t) => t <= 60000),
  });
  return {
    scenario,
    messages,
    checks,
    times,
    status: checks.every((c) => c.ok) ? "Passed" : "Failed",
  };
}
export function moveStep(flow, from, to) {
  if (from === to || !flow.steps[from] || !flow.steps[to]) return;
  const [item] = flow.steps.splice(from, 1);
  flow.steps.splice(to, 0, item);
}

export function open(ctx) {
  const d = dialog(
    "Branching scenarios",
    "Drag a step by its grip or use the arrows. The first step starts the flow. A missed phrase follows the alternate route. The last reply must match.",
  );
  const q = (s) => d.querySelector(s),
    note = (t) => (q(".eb-note").textContent = t);
  const local = ctx.cfg?.url ? ctx.cfg : null;
  let controller, drag, last;
  d.addEventListener("close", () => controller?.abort());
  const options = (s, key) =>
    [
      ["next", "Following step"],
      ["end", "End"],
      ...draft.steps
        .map((x, i) => [x.id, "Step " + (i + 1)])
        .filter(([id]) => id !== s.id),
    ]
      .map(
        ([id, title]) =>
          `<option value="${id}" ${s[key] === id ? "selected" : ""}>${title}</option>`,
      )
      .join("");
  function reset() {
    last = null;
    note("");
    q(".eb-results").replaceChildren();
  }
  function draw() {
    reset();
    q(".eb-body").innerHTML =
      `<fieldset><div class="eb-line"><label>Flow name<input maxlength="120" data-field="name" value="${escape(draft.name)}"></label>
  <div class="eb-buttons"><button data-eb="reset">Example</button><button data-eb="load">Import JSON</button><input type="file" accept=".json" hidden><button data-eb="export">Export JSON</button></div></div>
  <div class="eb-grid">${draft.steps
    .map(
      (s, i) => `<section data-index="${i}" class="eb-step">
  <div class="eb-line"><strong draggable="true" title="Drag to reorder">⠿ &nbsp; ${i === 0 ? "Start · 1" : "Step " + (i + 1)}</strong>
  <div class="eb-buttons"><button data-eb="up" aria-label="Move step ${i + 1} up" ${!i ? "disabled" : ""}>↑</button><button data-eb="down" aria-label="Move step ${i + 1} down" ${i === draft.steps.length - 1 ? "disabled" : ""}>↓</button><button data-eb="remove" aria-label="Remove step ${i + 1}" ${draft.steps.length === 1 ? "disabled" : ""}>×</button></div></div>
  <label>Customer says<textarea rows="2" data-field="prompt" maxlength="500">${escape(s.prompt)}</textarea></label>
  <label>Agent reply<select data-field="match"><option value="contains">Contains phrase</option><option value="exact" ${s.match === "exact" ? "selected" : ""}>Equals exactly</option></select></label>
  <input aria-label="Expected phrase for step ${i + 1}" data-field="phrase" maxlength="120" value="${escape(s.phrase)}">
  <div class="eb-routes"><label>✓ Match<select data-field="yes">${options(s, "yes")}</select></label><label>↳ Otherwise<select data-field="no">${options(s, "no")}</select></label></div></section>`,
    )
    .join("")}</div>
  <div class="eb-buttons"><button data-eb="add" ${draft.steps.length >= 12 ? "disabled" : ""}>+ Add step</button>
  <button data-eb="demo" class="primary">Run locally</button>${local ? `<button data-eb="agent">Run on ${escape(local.name || "agent")}</button>` : ""}</div>
  <p>Draft stays until reload. Export to keep it. Connected runs send the chosen path once and may incur charges.</p></fieldset>`;
  }
  const index = (el) => Number(el.closest("[data-index]")?.dataset.index);
  d.oninput = (e) => {
    const key = e.target.dataset.field;
    if (!key) return;
    (key === "name" ? draft : draft.steps[index(e.target)])[key] =
      e.target.value;
    reset();
  };
  d.onchange = async (e) => {
    if (!e.target.files?.length) return;
    try {
      const file = e.target.files[0];
      if (file.size > 100000) throw Error("Flow exceeds 100 KB.");
      draft = cleanFlow(JSON.parse(await file.text()));
      draw();
      note("Flow imported.");
    } catch (error) {
      note(error.message);
    }
  };
  d.ondragstart = (e) => {
    if (!e.target.matches("strong") || controller) {
      e.preventDefault();
      return;
    }
    drag = index(e.target);
    e.dataTransfer.setData("text/plain", String(drag));
  };
  d.ondragover = (e) => {
    if (drag === undefined || !e.target.closest(".eb-step")) return;
    e.preventDefault();
    q(".eb-over")?.classList.remove("eb-over");
    e.target.closest(".eb-step").classList.add("eb-over");
  };
  d.ondragend = () => {
    drag = undefined;
    q(".eb-over")?.classList.remove("eb-over");
  };
  d.ondrop = (e) => {
    if (drag === undefined) return;
    e.preventDefault();
    moveStep(draft, drag, index(e.target));
    drag = undefined;
    draw();
  };
  d.addEventListener("click", async (e) => {
    const act = e.target.dataset.eb,
      i = index(e.target);
    if (!act || controller || act === "close") return;
    try {
      if (act === "save") {
        ctx.addScenarios([structuredClone(last.scenario)]);
        e.target.disabled = true;
        note("Path added to Scenarios.");
        return;
      }
      if (act === "history") {
        ctx.addRun(last.run);
        e.target.disabled = true;
        note("Saved to run history.");
        return;
      }
      if (act === "export") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([JSON.stringify(cleanFlow(draft), null, 2)], {
            type: "application/json",
          }),
        );
        a.download = "branch-flow.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        return;
      }
      if (act === "load") {
        q("[type=file]").click();
        return;
      }
      if (act === "demo" || act === "agent") {
        reset();
        controller = new AbortController();
        q("fieldset").disabled = true;
        note("Running… Close to stop.");
        try {
          const cfg = act === "demo" ? {} : local;
          const result = await runFlow(draft, cfg, controller.signal);
          if (!d.open) return;
          last = {
            scenario: result.scenario,
            run: {
              name: cfg.name || "Demo flow",
              demo: !cfg.url,
              date: new Date().toISOString(),
              schemaVersion: 2,
              results: [result],
            },
          };
          note(result.status + " · " + result.scenario.name);
          q(".eb-results").innerHTML =
            result.times
              .map(
                (ms, i) =>
                  `<article><small>${escape(result.checks[i].label)} · ${ms} ms</small>${escape(result.messages[2 * i].content)}<br><b>${escape(result.messages[2 * i + 1].content)}</b></article>`,
              )
              .join("") +
            `<div class="eb-buttons"><button data-eb="save" class="primary">Add path to suite</button><button data-eb="history">Save run</button></div>`;
          q(".eb-note").scrollIntoView({ block: "nearest" });
        } finally {
          controller = null;
          q("fieldset").disabled = false;
        }
        return;
      }
      if (act === "add") {
        const prev = draft.steps.at(-1);
        if (prev.yes === "end") prev.yes = "next";
        draft.steps.push({
          id: randomId(),
          prompt: "",
          phrase: "",
          match: "contains",
          yes: "end",
          no: "end",
        });
      }
      if (act === "reset") draft = structuredClone(sampleFlow);
      if (act === "remove") {
        const [removed] = draft.steps.splice(i, 1);
        for (const s of draft.steps)
          for (const key of ["yes", "no"])
            if (s[key] === removed.id) s[key] = "end";
      }
      if (act === "up" || act === "down")
        moveStep(draft, i, i + (act === "up" ? -1 : 1));
      draw();
      if (act === "add") q(".eb-step:last-child textarea").focus();
    } catch (err) {
      note(err.message);
    }
  });
  draw();
}
