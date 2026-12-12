const fs = require("node:fs"),
  lucide = require("lucide");
const read = (p) => fs.readFileSync(p, "utf8");
const icons = {};
for (const name of "ExternalLink Workflow Terminal GitPullRequest Building2 Trophy Blocks Users ChartNoAxesCombined Sparkles BrainCircuit AudioLines LayoutDashboard Layers History Settings Play Download Search ChevronDown ChevronRight Check X Clock3 CircleCheck CircleX Plus Trash2 Pencil Upload ArrowLeft RefreshCw CalendarDays Headphones Languages PhoneForwarded CalendarClock CalendarX CreditCard DollarSign Mic FlaskConical Square Activity SlidersHorizontal FileJson Zap Volume2".split(
  " ",
)) {
  icons[name] = lucide[name]
    .map(
      ([tag, attrs]) =>
        "<" +
        tag +
        " " +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(" ") +
        "/>",
    )
    .join("");
}
const font = fs
  .readFileSync(
    require.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
  )
  .toString("base64");
const { buildSync } = require("esbuild");
const code = buildSync({
  entryPoints: ["app.js"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  charset: "utf8",
  legalComments: "none",
  define: { __ICONS__: JSON.stringify(icons) },
}).outputFiles[0].text;
const css = [
  "style.css",
  "simulator.css",
  "reports.css",
  "voice.css",
  "team.css",
  ...fs
    .readdirSync("studio")
    .filter((x) => x.endsWith(".css"))
    .sort()
    .map((x) => "studio/" + x),
]
  .map(read)
  .join("\n")
  .replace("FONTDATA", font);
fs.writeFileSync(
  "index.html",
  read("shell.html")
    .replace("/*CSS*/", () => css)
    .replace("/*JS*/", () =>
      code.replaceAll(
        /<\/script/gi,
        (x) => "<" + String.fromCharCode(92) + x.slice(1),
      ),
    ),
);
const licenses = ["lucide", "@fontsource-variable/inter"]
  .map((pkg) => read(require("node:path").join("node_modules", pkg, "LICENSE")))
  .join("\n");
fs.appendFileSync("index.html", "\n<!--\n" + licenses + "\n-->\n");
