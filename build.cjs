const fs = require("node:fs"),
  lucide = require("lucide");
const read = (p) => fs.readFileSync(p, "utf8");
const icons = {};
for (const name of "AudioLines LayoutDashboard Layers History Settings Play Download Search ChevronDown ChevronRight Check X Clock3 CircleCheck CircleX Plus Trash2 Pencil Upload ArrowLeft RefreshCw CalendarDays Headphones Languages PhoneForwarded CalendarClock CalendarX CreditCard DollarSign Mic FlaskConical Square Activity SlidersHorizontal FileJson Zap Volume2".split(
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
fs.writeFileSync(
  "index.html",
  read("shell.html")
    .replace("/*CSS*/", () => read("style.css").replace("FONTDATA", font))
    .replace(
      "/*JS*/",
      () =>
        "const icons=" +
        JSON.stringify(icons) +
        ", defaults=" +
        JSON.stringify(JSON.parse(read("suite.json"))).replaceAll(
          "<",
          "\\u003c",
        ) +
        ";\n" +
        read("engine.mjs").replaceAll("export ", "") +
        read("app.js"),
    ),
);
const licenses = ["lucide", "@fontsource-variable/inter"]
  .map((pkg) => read(require("node:path").join("node_modules", pkg, "LICENSE")))
  .join("\n");
fs.appendFileSync("index.html", "\n<!--\n" + licenses + "\n-->\n");
