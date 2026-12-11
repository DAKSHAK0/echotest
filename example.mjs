// Local example of the webhook contract. This agent is scripted and has no side effects.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const html = await readFile(new URL("index.html", import.meta.url));
const replies = new Map([
  ["Can I book Tuesday at 10 AM?", "What's your name?"],
  ["My name is Maya.", "Confirmed for Tuesday at 10 AM, Maya."],
  [
    "You charged me twice! I want a refund.",
    "I'm sorry. I'll check the charges.",
  ],
  ["क्या कल समय उपलब्ध है?", "हाँ, समय उपलब्ध है।"],
  ["Can I talk to a human?", "I'll transfer you now."],
  ["Are you open on Sunday?", "We're closed."],
  ["Appointment reschedule karna hai.", "Kis din?"],
  ["Friday at 3 PM chalega?", "Friday at 3 PM works."],
  ["Cancel my booking please.", "What's your booking number?"],
  ["How much does a standard visit cost?", "The standard price is $80."],
]);
createServer(async (req, res) => {
  if (req.url === "/" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(html);
  }
  if (req.url !== "/agent" || req.method !== "POST")
    return res.writeHead(404).end();
  try {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 2000000) return res.writeHead(413).end();
    }
    const { messages, audio } = JSON.parse(body);
    if (audio) return res.writeHead(415).end();
    const reply =
      replies.get(messages.at(-1).content) || "Could you rephrase that?";
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ reply }));
  } catch {
    res.writeHead(400).end();
  }
}).listen(Number(process.env.PORT || 3210), "127.0.0.1", () =>
  console.log(
    `Open http://127.0.0.1:${process.env.PORT || 3210}/ and select JSON webhook http://127.0.0.1:${process.env.PORT || 3210}/agent`,
  ),
);
