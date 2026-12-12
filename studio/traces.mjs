import { panel, eachAttempt, esc, ms } from "./leaderboard.mjs";
const id = (n) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
const nano = (x) =>
  BigInt(Math.floor(x)) * 1000000n + BigInt(Math.round((x % 1) * 1e6));
const attrs = (obj) =>
  Object.entries(obj)
    .filter(([, v]) => v !== undefined)
    .map(([key, v]) => ({
      key,
      value:
        typeof v === "number" ? { doubleValue: v } : { stringValue: String(v) },
    }));

// Export only measured spans. Names, timings and token counts are sufficient for this view.
export function toOTLP(run) {
  const spans = [],
    traceId = id(16);
  let turn = 0;
  for (const [i, r] of run.results.entries()) {
    for (const attempt of eachAttempt(r))
      for (const p of attempt.spans || []) {
        if (
          ![p.startMs, p.durationMs].every((x) => Number.isFinite(x) && x >= 0)
        )
          continue;
        const start = nano(p.startMs);
        spans.push({
          traceId,
          spanId: id(8),
          name: p.name || "agent.turn",
          kind: 3,
          startTimeUnixNano: String(start),
          endTimeUnixNano: String(start + nano(p.durationMs)),
          status: { code: p.error ? 2 : 1 },
          attributes: attrs({
            "echotest.scenario": i + 1,
            "gen_ai.usage.input_tokens": p.inputTokens,
            "gen_ai.usage.output_tokens": p.outputTokens,
            "echotest.cost_usd": p.costUsd,
          }),
        });
        turn++;
      }
  }
  if (!turn)
    throw Error(
      "No measured timestamps in this run. Capture a live run or import an OTLP file.",
    );
  const startTimeUnixNano = spans
    .map((x) => x.startTimeUnixNano)
    .reduce((a, b) => (BigInt(a) < BigInt(b) ? a : b));
  const endTimeUnixNano = spans
    .map((x) => x.endTimeUnixNano)
    .reduce((a, b) => (BigInt(a) > BigInt(b) ? a : b));
  const spanId = id(8);
  for (const s of spans) s.parentSpanId = spanId;
  spans.unshift({
    traceId,
    spanId,
    name: "EchoTest · observed window",
    kind: 1,
    startTimeUnixNano,
    endTimeUnixNano,
  });
  return {
    resourceSpans: [
      {
        resource: { attributes: attrs({ "service.name": "echotest" }) },
        scopeSpans: [{ scope: { name: "echotest" }, spans }],
      },
    ],
  };
}
const timestamp = (s) => {
  if (!/^\d{1,20}$/.test(String(s)))
    throw Error("Invalid OTLP nanosecond timestamp.");
  return BigInt(s);
};
const validID = (s, n) =>
  typeof s === "string" &&
  s.length === n &&
  /^[a-f\d]+$/i.test(s) &&
  !/^0+$/.test(s);
export function parseOTLP(data) {
  if (!Array.isArray(data?.resourceSpans))
    throw Error("Expected OTLP JSON with resourceSpans.");
  const groups = new Map();
  let count = 0;
  for (const resource of data.resourceSpans)
    for (const scope of resource.scopeSpans || [])
      for (const s of scope.spans || []) {
        if (++count > 50000) throw Error("Limit the file to 50,000 spans.");
        if (
          !validID(s.traceId, 32) ||
          !validID(s.spanId, 16) ||
          typeof s.name !== "string"
        )
          throw Error("Missing or invalid OTLP span ID or name.");
        const start = timestamp(s.startTimeUnixNano),
          end = timestamp(s.endTimeUnixNano);
        if (end < start) throw Error("Span ended before it began.");
        const group = groups.get(s.traceId) || new Map();
        if (group.has(s.spanId)) throw Error("Duplicate OTLP span ID.");
        const attrs = Object.fromEntries(
          (s.attributes || [])
            .filter((a) =>
              /^(?:gen_ai\.(?:usage|system|request\.model|provider|operation|response\.(?:time|model|latency))|(?:stt|tts|asr|openai|anthropic|elevenlabs|deepgram)\.(?:latency|duration|time|ttfb|model)|echotest\.|llm\.|http.response.status_code|server\.timing)/.test(
                a.key,
              ),
            )
            .map((a) => [
              a.key,
              a.value?.stringValue ?? a.value?.doubleValue ?? a.value?.intValue,
            ]),
        );
        group.set(s.spanId, {
          id: s.spanId,
          parent: s.parentSpanId,
          name: s.name,
          start,
          duration: Number(end - start) / 1e6,
          error: s.status?.code === 2 || s.status?.code === "STATUS_CODE_ERROR",
          attrs,
        });
        groups.set(s.traceId, group);
      }
  if (!count) throw Error("The file has no spans.");
  return [...groups].map(([traceId, group]) => {
    const spans = [...group.values()].sort(
      (a, b) => Number(a.start - b.start) || b.duration - a.duration,
    );
    const parents = new Set(spans.map((p) => p.parent)),
      first = spans[0].start;
    let bottleneck = null,
      total = 0;
    for (const s of spans) {
      s.offset = Number(s.start - first) / 1e6;
      delete s.start;
      total = Math.max(total, s.offset + s.duration);
      if (
        !parents.has(s.id) &&
        (!bottleneck || bottleneck.duration < s.duration)
      )
        bottleneck = s;
      let ancestor = group.get(s.parent);
      s.depth = 0;
      while (ancestor && s.depth < 8) {
        s.depth++;
        ancestor = group.get(ancestor.parent);
      }
    }
    return { traceId, spans, bottleneck, total };
  });
}
export function open(ctx) {
  const { d, base, q, selected } = panel(
    ctx,
    "Trace waterfall",
    `<div class="an-top"><button class="an-import">Import OTLP JSON</button><input type="file" hidden accept=".json"><button class="an-export">Export OTLP JSON</button></div>
 <p>Import OpenTelemetry JSON from your provider to inspect nested operations. Live runs show measured client spans. No transcript is exported.</p>
 <select aria-label="Trace"></select><div class="an-water"></div>`,
  );
  const pick = q("select[aria-label=Trace]"),
    view = q(".an-water"),
    save = q(".an-export"),
    error = q("[role=alert]");
  let raw, traces;
  const render = () => {
    const { spans, bottleneck, total } = traces[pick.value];
    view.innerHTML = `<h3>${ms(total)} elapsed · ${spans.length} spans</h3>
  <p>${bottleneck ? `Longest leaf · ${esc(bottleneck.name)} took ${ms(bottleneck.duration)}. Review this operation first.` : "No leaf spans identified."} Overlapping spans can run in parallel.</p>
  <div class="an-bars"></div>`;
    let index = 0;
    const more = document.createElement("button");
    more.textContent = "Show more spans";
    function append() {
      const batch = spans.slice(index, index + 100);
      q(".an-bars").insertAdjacentHTML(
        "beforeend",
        batch
          .map(
            (s) =>
              `<details><summary style="padding-left:${s.depth * 6}px"><span>${s.error ? "Error · " : ""}${esc(s.name)}</span><span class="an-track"><span style="left:${(100 * s.offset) / (total || 1)}%;width:${(100 * s.duration) / (total || 1)}%;background:${s.error ? "#bc4057" : s === bottleneck ? "#bd6806" : "#008779"}"></span></span><span>${ms(s.duration)}</span></summary><p>Start +${ms(s.offset)} · span ${s.id}${s.parent ? " · parent " + esc(s.parent) : ""}</p>${Object.entries(
                s.attrs,
              )
                .map(([k, v]) => `<p>${esc(k)} · ${esc(v)}</p>`)
                .join("")}</details>`,
          )
          .join(""),
      );
      index += batch.length;
      more.hidden = index >= spans.length;
    }
    more.onclick = append;
    view.append(more);
    append();
  };
  function load(data, imported) {
    traces = parseOTLP(data);
    raw = data;
    save.disabled = imported;
    pick.replaceChildren(
      ...traces.map(
        (t, i) =>
          new Option((imported ? "Imported" : "Run") + " · " + t.traceId, i),
      ),
    );
    pick.hidden = false;
    render();
    error.textContent = "";
  }
  base.onchange = () => {
    try {
      load(toOTLP(selected()), false);
    } catch (e) {
      pick.hidden = true;
      save.disabled = true;
      view.textContent = e.message;
      error.textContent = "";
    }
  };
  pick.onchange = render;
  const file = q("input[type=file]");
  q(".an-import").onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    try {
      if (f.size > 25 * 1024 * 1024) throw Error("File exceeds 25 MB.");
      load(JSON.parse(await f.text()), true);
      base.selectedIndex = -1;
    } catch (e) {
      error.textContent = e.message;
    } finally {
      file.value = "";
    }
  };
  save.onclick = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(raw)], { type: "application/json" }),
    );
    link.download = "echotest-otlp.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  };
  base.onchange();
  return d;
}
