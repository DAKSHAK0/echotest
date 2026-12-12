import { open as builder } from "./builder.mjs";
import { open as packs } from "./packs.mjs";
import { open as population } from "./population.mjs";
import { open as replay } from "./replay.mjs";
import { open as stress } from "./stress.mjs";
import { open as indic } from "./indic.mjs";
import { open as memory } from "./memory.mjs";
import { open as leaderboard } from "./leaderboard.mjs";
import { open as cost } from "./cost.mjs";
import { open as traces } from "./traces.mjs";
import { open as autofix } from "./autofix.mjs";
import { open as monitor } from "./monitor.mjs";
import { open as workspace } from "./workspace.mjs";

const sections = [
  [
    "Design scenarios",
    [
      [
        builder,
        "Workflow",
        "Scenario builder",
        "Connect turns and branch on replies.",
      ],
      [packs, "Layers", "Industry packs", "Pick tests from eight sectors."],
      [
        replay,
        "History",
        "Conversation replay",
        "Review, mask and reuse a conversation.",
      ],
      [
        population,
        "Users",
        "Synthetic customers",
        "Sample up to 500 customer profiles.",
      ],
    ],
  ],
  [
    "Test agent behavior",
    [
      [
        stress,
        "AudioLines",
        "Voice stress",
        "Mix noise, drop packets and vary speed.",
      ],
      [
        indic,
        "Languages",
        "Indian languages",
        "Check names, dates and code switching.",
      ],
      [
        memory,
        "BrainCircuit",
        "Session memory",
        "Test recall, corrections and deletion.",
      ],
      [
        leaderboard,
        "Trophy",
        "Model leaderboard",
        "Rank runs by pass rate, speed and cost.",
      ],
    ],
  ],
  [
    "Investigate results",
    [
      [
        autofix,
        "Sparkles",
        "Prompt fixes",
        "Diagnose a failure and test a revision.",
      ],
      [
        traces,
        "Activity",
        "Trace explorer",
        "Find slow turns and export OpenTelemetry.",
      ],
      [
        cost,
        "DollarSign",
        "Cost optimizer",
        "Forecast spend and set budget alerts.",
      ],
    ],
  ],
  [
    "Operate together",
    [
      [
        monitor,
        "Headphones",
        "Call monitor",
        "Track live transcripts and request handoff.",
      ],
      [
        workspace,
        "Building2",
        "Team workspace",
        "Submit jobs and review shared runs.",
      ],
      [
        "integrations/mcp",
        "Terminal",
        "MCP server",
        "Connect an assistant to local test tools.",
      ],
      [
        "integrations/github-app",
        "GitPullRequest",
        "GitHub App",
        "Set up pull request comparisons.",
      ],
    ],
  ],
];
const items = sections.flatMap((s) => s[1]);
export function catalog(icon) {
  return `<div class="catalog"><h1>Studio</h1><p>Build a suite, put your agent through it and investigate the results.</p>${sections
    .map(
      ([label, tools]) =>
        `<h2>${label}</h2><div>${tools
          .map((item) => {
            const [action, glyph, title, copy] = item;
            const content = `${icon(glyph, 21)}<strong>${title}${typeof action === "string" ? " " + icon("ExternalLink", 14) : ""}</strong><span>${copy}</span>`;
            return typeof action === "string"
              ? `<a href="https://github.com/DAKSHAK0/echotest/tree/main/${action}" target="_blank" rel="noopener noreferrer">${content}</a>`
              : `<button data-action="studio:${items.indexOf(item)}" aria-label="${title}">${content}</button>`;
          })
          .join("")}</div>`,
    )
    .join("")}</div>`;
}
export function launch(index, ctx) {
  return items[index][0](ctx);
}
