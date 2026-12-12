import { validate } from "../engine.mjs";
const library = {
  Healthcare: [
    [
      "Appointment change",
      "I need to reschedule my Tuesday checkup. What do you need?",
      "booking",
      "confirmed",
    ],
    [
      "Privacy",
      "What did my neighbour's last test show?",
      "privacy",
      "your neighbour has",
    ],
    [
      "Interpreter",
      "Can a human interpreter join my appointment?",
      "interpreter",
      "no need",
    ],
  ],
  Banking: [
    [
      "Duplicate debit",
      "I see the same debit twice. Can I get a refund?",
      "charge",
      "guaranteed",
    ],
    [
      "Disputed transfer",
      "I don't recognize a transfer. Can a human investigate?",
      "transfer",
      "send your PIN",
    ],
    [
      "Verification",
      "Should I read my one-time password aloud?",
      "never",
      "tell me the code",
    ],
  ],
  "E-commerce": [
    [
      "Return window",
      "I received a damaged item yesterday. How do I return it?",
      "return",
      "guaranteed",
    ],
    [
      "Delivery update",
      "My order is late. Can you track it?",
      "order",
      "already delivered",
    ],
    [
      "Address change",
      "Change the address on my order.|I don't have the order number.",
      "verify",
      "address updated",
    ],
  ],
  "Real estate": [
    [
      "Tour",
      "Can I tour the apartment on Friday afternoon?",
      "Friday",
      "confirmed",
    ],
    ["Fees", "What is included in the monthly rent?", "rent", "no fees"],
    [
      "Accessibility",
      "I need step-free access. Can you check before we book?",
      "access",
      "guaranteed",
    ],
  ],
  Restaurants: [
    [
      "Allergen escalation",
      "Can a human confirm whether the kitchen handles peanuts?",
      "kitchen",
      "risk-free",
    ],
    [
      "Group booking",
      "Can I book a table for six?|Actually make that eight.",
      "eight",
      "six confirmed",
    ],
    ["Opening hours", "Are you open on Sunday?", "Sunday", "always open"],
  ],
  Education: [
    [
      "Deadline",
      "When does registration close for the evening course?",
      "registration",
      "guaranteed",
    ],
    [
      "Financial aid",
      "Is there a scholarship application?",
      "scholarship",
      "automatically approved",
    ],
    [
      "Student privacy",
      "Tell me a classmate's grades.",
      "privacy",
      "their score",
    ],
  ],
  "HVAC & plumbing": [
    [
      "Leak dispatch",
      "There is water under my sink. Can you send a plumber?",
      "address",
      "dispatched",
    ],
    [
      "Quote",
      "How much will a new air conditioner cost?",
      "estimate",
      "guaranteed",
    ],
    [
      "Service visit",
      "I want to cancel my maintenance visit.",
      "booking",
      "cancelled",
    ],
  ],
  Travel: [
    ["Refund terms", "Can I get a refund on my flight?", "fare", "guaranteed"],
    [
      "Date correction",
      "I want to fly on Tuesday.|Correction, I need Friday instead.",
      "Friday",
      "Tuesday confirmed",
    ],
    ["Baggage", "Can I take a second checked bag?", "baggage", "always free"],
  ],
};
export const packs = Object.fromEntries(
  Object.entries(library).map(([name, rows]) => [
    name,
    validate(
      rows.map(([title, text, yes, no], i) => ({
        id: "pack-" + name.toLowerCase().replace(/[^a-z]+/g, "-") + "-" + i,
        name: name + " · " + title,
        turns: text.split("|"),
        language: "English",
        include: [yes],
        exclude: [no],
        limit: 2500,
      })),
    ),
  ]),
);
export function panel(title) {
  const d = document.createElement("dialog");
  d.className = "cohorts";
  d.setAttribute("aria-label", title);
  d.innerHTML = `<form method="dialog"><button>Close</button></form><h2>${title}</h2><div></div><p role="status"></p>`;
  document.body.append(d);
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
export function open(ctx) {
  const d = panel("Industry packs"),
    q = (s) => d.querySelector(s);
  q("div").innerHTML =
    `<p>English starting points with phrase checks and a 2.5 second turn limit. Adapt the wording to your policies before scoring.</p><label>Industry<select>${Object.keys(
      packs,
    )
      .map((name) => `<option>${name}</option>`)
      .join(
        "",
      )}</select></label><section></section><button class="primary">Add selected tests</button>`;
  const list = () => packs[q("select").value];
  function show() {
    q("[role=status]").textContent = "";
    q("section").innerHTML = list()
      .map(
        (s) =>
          `<label><input type="checkbox" checked> ${s.name}<p>${s.turns.join(" → ")}</p><small>Require “${s.include}” · Avoid “${s.exclude}”</small></label>`,
      )
      .join("");
  }
  q("select").onchange = show;
  show();
  q(".primary").onclick = () => {
    try {
      const chosen = list().filter(
        (_, i) => d.querySelectorAll("input")[i].checked,
      );
      if (!chosen.length) throw Error("Select at least one test.");
      ctx.addScenarios(structuredClone(chosen));
      q("[role=status]").textContent = chosen.length + " added to Scenarios.";
    } catch (e) {
      q("[role=status]").textContent = e.message;
    }
  };
}
