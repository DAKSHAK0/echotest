import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const key = () => randomBytes(32).toString("hex");
writeFileSync(
  ".env",
  [
    "DATA_KEY=" + key(),
    "DB_PASSWORD=" + key(),
    "API_USERS='" +
      JSON.stringify([
        { tenant: "lab", role: "admin", actor: "owner", token: key() },
      ]) +
      "'",
    "AGENTS='" + JSON.stringify({ lab: { demo: true } }) + "'",
    "",
  ].join("\n"),
  { flag: "wx", mode: 0o600 },
);
console.log("Local demo settings created in .env. Keep this file private.");
