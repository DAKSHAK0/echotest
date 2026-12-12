// A monitor connection deliberately never carries audio. Adapters must confirm
// consent per conversation before sending any transcript or identifying label.
const validId = (v) =>
  typeof v === "string" && /^[a-zA-Z0-9_.:-]{1,80}$/.test(v);
const moods = ["positive", "neutral", "negative"];
const duration = (v) => Number.isFinite(v) && v >= 0 && v <= 86400000;
export function monitorURL(input, host = location.hostname) {
  const u = new URL(input);
  const local = (h) => ["127.0.0.1", "localhost", "[::1]"].includes(h);
  if (
    (u.protocol !== "wss:" &&
      !(u.protocol === "ws:" && local(u.hostname) && local(host))) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error(
      "Use WSS with no credentials, query or fragment. Local WS requires a loopback dashboard.",
    );
  return u.href;
}
export function mood(text) {
  if (
    /\b(angry|upset|frustrated|unhappy|wrong|disappointed|unacceptable|terrible)\b|परेशान|नाराज़/i.test(
      text,
    )
  )
    return "negative";
  if (/\b(great|perfect|happy|thanks|excellent)\b|धन्यवाद/i.test(text))
    return "positive";
  return "neutral";
}
export function applyFrame(calls, f) {
  if (!validId(f?.id) || !Number.isSafeInteger(f.seq) || f.seq < 0)
    return false;
  const c = calls.get(f.id);
  if (f.type === "end" || f.consent === false) return calls.delete(f.id);
  if (c && f.seq <= c.seq) return false;
  if (f.type === "start") {
    if (c || calls.size >= 100 || f.consent !== true) return false;
    calls.set(f.id, {
      id: f.id,
      seq: f.seq,
      label: typeof f.label === "string" ? f.label.slice(0, 80) : f.id,
      lines: [],
      sentiment: "neutral",
      silenceMs: 0,
      latencyMs: null,
      alert: "",
      request: null,
      human: false,
    });
    return true;
  }
  if (!c) return false;
  switch (f.type) {
    case "turn":
      if (
        !["customer", "agent", "human"].includes(f.role) ||
        typeof f.text !== "string" ||
        !f.text.trim() ||
        f.text.length > 2000
      )
        return false;
      c.lines.push({ role: f.role, text: f.text });
      if (c.lines.length > 100) c.lines.shift();
      c.silenceMs = 0;
      if (f.role === "customer") {
        c.sentiment = moods.includes(f.sentiment) ? f.sentiment : mood(f.text);
        if (/\b(human|supervisor|real person)\b/i.test(f.text))
          c.alert = "Customer requested a person";
      } else if (duration(f.latencyMs)) c.latencyMs = f.latencyMs;
      break;
    case "metrics":
      if (!duration(f.silenceMs)) return false;
      c.silenceMs = f.silenceMs;
      if (duration(f.latencyMs)) c.latencyMs = f.latencyMs;
      break;
    case "escalate":
      c.alert =
        typeof f.reason === "string" && f.reason.trim()
          ? f.reason.slice(0, 180)
          : "Attention requested";
      break;
    case "takeover_result":
      if (
        !c.request ||
        f.requestId !== c.request ||
        typeof f.accepted !== "boolean"
      )
        return false;
      c.request = null;
      c.human = f.accepted;
      c.alert = f.accepted ? "" : "Takeover declined. Contact the supervisor.";
      break;
    default:
      return false;
  }
  c.seq = f.seq;
  return true;
}
export const alertFor = (c) =>
  c.human
    ? ""
    : c.alert ||
      (c.silenceMs >= 5000
        ? "Silence over 5 seconds"
        : c.sentiment === "negative"
          ? "Negative tone"
          : c.latencyMs >= 1500
            ? "Slow response"
            : "");
const demo = [
  [
    "Billing · 104",
    [
      "I am frustrated. I paid twice.",
      "I’ll look up both transactions.",
      "Please connect a supervisor.",
      "I can ask a specialist to join.",
    ],
    1720,
  ],
  [
    "Booking · 218",
    [
      "Can I arrive at noon?",
      "Noon is available.",
      "Great, thanks!",
      "Your time is reserved.",
    ],
    380,
  ],
  [
    "Support · 315",
    [
      "मुझे अपनी बुकिंग बदलनी है।",
      "आप कौन सा समय चाहते हैं?",
      "कल सुबह 10 बजे।",
      "मैं समय देख रहा हूँ।",
    ],
    645,
  ],
];
export function open() {
  const d = document.createElement("dialog");
  d.className = "studio-team";
  d.setAttribute("aria-label", "Call monitor");
  document.body.append(d);
  d.innerHTML = `<header><div><small>OPERATIONS</small><h2>Call monitor</h2></div><button data-close>Close</button></header>
 <div class="st-tools"><button data-demo>Restart demo</button><button data-stop>Disconnect</button><strong role="status"></strong></div>
 <details><summary>Connect a monitoring adapter</summary>
 <form><label>WebSocket URL<input type="url" required placeholder="wss://your-adapter.example/monitor" name="url"></label>
 <label>Session token (optional)<input name="token" type="password" autocomplete="off"></label>
 <label><input required type="checkbox"> I’m authorized to monitor these calls and the adapter verifies participant consent.</label>
 <p>Use the EchoTest monitoring protocol with your provider bridge. Transcripts stay in this dialog. Takeover requests can affect live calls.</p>
 <button class="primary">Connect stream</button></form></details>
 <div class="st-grid"></div><div class="st-pane"><aside aria-label="Active calls"></aside><section aria-label="Conversation"></section></div>
 <p>Sentiment comes from the adapter or a simple English and Hindi keyword estimate. Confirm the context before intervening.</p>`;
  const q = (s) => d.querySelector(s);
  const calls = new Map(),
    pending = new Map();
  let selected,
    socket,
    clock,
    tick = 0,
    mode = "demo",
    skipped = 0;
  function node(parent, tag, label, cls = "") {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = label;
    parent.append(el);
    return el;
  }
  function status(msg) {
    q("[role=status]").textContent = msg;
  }
  function event(f) {
    if (!applyFrame(calls, f)) {
      skipped++;
      return;
    }
    const c = calls.get(f.id);
    if (!c?.request) {
      clearTimeout(pending.get(f.id));
      pending.delete(f.id);
    }
    if (!calls.has(selected)) selected = calls.keys().next().value;
  }
  function simulate() {
    demo.forEach(([label, words, ms], i) => {
      const id = "demo-" + i;
      if (!tick) event({ type: "start", id, seq: 0, label, consent: true });
      const c = calls.get(id);
      if (!c || c.human) return;
      const line = tick % 6;
      event(
        line < 4
          ? {
              id,
              seq: tick + 1,
              type: "turn",
              role: line % 2 ? "agent" : "customer",
              text: words[line],
              latencyMs: ms,
            }
          : {
              id,
              seq: tick + 1,
              type: "metrics",
              silenceMs: i === 2 ? 6200 : 950,
            },
      );
    });
    tick++;
    paint();
  }
  function disconnect() {
    const old = socket;
    socket = null;
    old?.close();
    clearInterval(clock);
    clock = null;
    pending.forEach((t) => clearTimeout(t));
    pending.clear();
    calls.clear();
    tick = 0;
    selected = null;
    skipped = 0;
    mode = "off";
    status("Disconnected");
    paint();
  }
  function handoff(c) {
    if (
      c.request ||
      c.human ||
      !confirm(
        (mode === "demo" ? "Simulate" : "Send") +
          " a human takeover request for " +
          c.label +
          "?",
      )
    )
      return;
    const requestId = crypto.randomUUID();
    if (mode === "live" && socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ type: "takeover", id: c.id, requestId }));
    else if (mode !== "demo") return;
    c.request = requestId;
    pending.set(
      c.id,
      setTimeout(
        () => {
          if (c.request !== requestId) return;
          if (mode === "demo")
            event({
              id: c.id,
              type: "takeover_result",
              seq: c.seq + 1,
              requestId,
              accepted: true,
            });
          else {
            c.alert =
              "No acknowledgement. Verify with your supervisor before retrying.";
            c.request = null;
          }
          paint();
        },
        mode === "demo" ? 600 : 15000,
      ),
    );
    paint();
  }
  function paint() {
    const grid = q(".st-grid"),
      list = q("aside"),
      view = q("section"),
      all = [...calls.values()];
    const old = view.querySelector(".st-stream");
    const follow =
      !old ||
      old.scrollHeight - old.clientHeight - old.scrollTop < 30 ||
      old.dataset.stream !== selected;
    const y = old?.scrollTop || 0;
    grid.replaceChildren();
    list.replaceChildren();
    view.replaceChildren();
    for (const [k, n] of [
      ["Active calls", all.length],
      ["Attention", all.filter(alertFor).length],
      ["Human", all.filter((c) => c.human).length],
      ["Ignored events", skipped],
    ]) {
      const metric = node(grid, "div", k);
      node(metric, "strong", n);
    }
    for (const call of all) {
      const alert = alertFor(call);
      const b = node(list, "button", call.label);
      b.setAttribute("aria-pressed", String(call.id === selected));
      node(
        b,
        "small",
        call.human
          ? "Human joined"
          : call.request
            ? "Request pending"
            : alert || "Monitoring",
        alert ? "st-warn" : "",
      );
      b.onclick = () => {
        selected = call.id;
        paint();
      };
    }
    const c = calls.get(selected);
    if (!c) {
      node(view, "p", "No active conversations with verified consent.");
      return;
    }
    node(view, "h3", c.label);
    node(
      view,
      "p",
      c.sentiment +
        " · " +
        (c.latencyMs === null
          ? "Awaiting reply"
          : Math.round(c.latencyMs) + " ms response") +
        " · " +
        (c.silenceMs / 1000).toFixed(1) +
        " s silence",
    );
    if (alertFor(c)) node(view, "p", alertFor(c), "st-warn");
    const button = node(
      view,
      "button",
      c.human
        ? "Human joined"
        : c.request
          ? "Request pending"
          : "Request takeover",
      "primary",
    );
    button.disabled = !!c.request || c.human;
    button.onclick = () => handoff(c);
    const log = node(view, "div", "", "st-stream");
    log.dataset.stream = c.id;
    for (const row of c.lines) {
      const box = node(log, "article", "", "st-" + row.role);
      node(box, "small", row.role);
      node(box, "div", row.text);
    }
    log.scrollTop = follow ? log.scrollHeight : y;
  }
  function start() {
    disconnect();
    mode = "demo";
    status("Simulated stream · no live calls");
    simulate();
    clock = setInterval(simulate, 2400);
  }
  q("[data-demo]").onclick = start;
  q("[data-stop]").onclick = disconnect;
  q("[data-close]").onclick = () => d.close();
  q("form").onsubmit = (e) => {
    e.preventDefault();
    try {
      const data = new FormData(e.target);
      const url = monitorURL(data.get("url"));
      disconnect();
      mode = "live";
      status("Connecting…");
      const ws = (socket = new WebSocket(url));
      ws.onopen = () => {
        if (socket !== ws) return;
        ws.send(
          JSON.stringify({
            type: "subscribe",
            version: 1,
            token: data.get("token") || undefined,
          }),
        );
        data.delete("token");
        status("Connected · live stream");
        q("details").open = false;
      };
      ws.onmessage = (msg) => {
        if (socket !== ws) return;
        try {
          if (typeof msg.data !== "string" || msg.data.length > 16384)
            throw Error();
          event(JSON.parse(msg.data));
        } catch {
          skipped++;
        }
        if (!clock)
          clock = setTimeout(() => {
            clock = null;
            paint();
          }, 120);
      };
      ws.onclose = () => {
        if (socket === ws) {
          disconnect();
          status("Stream closed. Check adapter settings.");
        }
      };
      ws.onerror = () => ws.close();
    } catch (err) {
      status(err.message);
    }
    q("[name=token]").value = "";
  };
  d.onclose = () => {
    disconnect();
    d.remove();
  };
  d.showModal();
  start();
}
