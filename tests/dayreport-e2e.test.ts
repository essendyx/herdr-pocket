// Tagesrückblick Ende zu Ende: echter Server, nachgebildetes herdr mit einem Agent, nachgebildeter Mailserver
import { test, expect, beforeAll, afterAll } from "bun:test";
import { createServer, type Server } from "net";
import { mkdirSync, utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const SID = "11111111-2222-4333-8444-666666666666";
// Kein Claude eingerichtet und keine Hintergrund-KI: der Rückblick kommt als Auszug aus dem Chat
const t = appServer({ kinds: ["codex"], before(home) {
  const dir = join(home, "src", "demo"), pd = join(home, ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(pd, { recursive: true }); mkdirSync(dir, { recursive: true });
  // Vor 5 Uhr beschreibt der Rückblick den Vortag, dann liegt auch der Chat am Vortag
  const day = new Date(); if (day.getHours() < 5) { day.setDate(day.getDate() - 1); day.setHours(12); }
  const at = day.toISOString(), l = (o: any) => JSON.stringify({ timestamp: at, cwd: dir, sessionId: SID, ...o }) + "\n";
  writeFileSync(join(pd, SID + ".jsonl"), l({ type: "user", uuid: "u1", message: { role: "user", content: "Baue die Anmeldung um" } })
    + l({ type: "assistant", uuid: "a1", parentUuid: "u1", message: { id: "m1", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "Die Anmeldung ist umgebaut." }], usage: { input_tokens: 1000, output_tokens: 100000 } } }));
  utimesSync(join(pd, SID + ".jsonl"), day, day);
} });
let smtp: Server, mail = "", port = 0;
beforeAll(async () => {
  smtp = createServer(s => {
    let data = false;
    s.on("error", () => {});
    s.write("220 test\r\n");
    s.on("data", b => {
      const x = b.toString();
      if (data) { mail += x; if (mail.endsWith("\r\n.\r\n")) { data = false; s.write("250 ok\r\n"); } return; }
      if (/^DATA/.test(x)) { data = true; s.write("354 los\r\n"); } else s.write("250 ok\r\n");
    });
  });
  await new Promise<void>(r => smtp.listen(0, "127.0.0.1", r)); port = (smtp.address() as any).port;
  t.panes.push({ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1", cwd: join(t.src, "demo"), agent: "claude", agent_status: "idle", screen: "", agent_session: { value: SID } });
  await t.start();
  for (let i = 0; i < 50 && !(await t.api("GET", "/api/state")).body.agents?.length; i++) await Bun.sleep(100);
}, 30000);
afterAll(async () => { await t.stop(); smtp.close(); });

const P = "/api/settings/day-report";
test("aus als Vorgabe, Kanal ohne Einrichtung abgelehnt, Jetzt senden verschickt die Mail", async () => {
  expect((await t.api("GET", P)).body).toMatchObject({ on: false, time: "21:00", channels: ["push"], ready: { email: false, telegram: false }, last: null });
  expect((await t.api("PUT", P, { channels: ["email"] })).status).toBe(409);
  expect((await t.api("PUT", "/api/settings/mail", { host: "127.0.0.1", port, security: "none", from: "ich@example.com", user: "" })).status).toBe(200);
  expect((await t.api("PUT", P, { on: true, time: "23:59", channels: ["email"] })).body).toMatchObject({ on: true, time: "23:59", channels: ["email"], sender: "ich@example.com" });
  await t.api("POST", P + "/run", {});
  let v: any;
  for (let i = 0; i < 100; i++) { v = (await t.api("GET", P)).body; if (!v.running && v.last) break; await Bun.sleep(100); }
  expect(v.last).toMatchObject({ agents: 1, sent: [{ channel: "email" }], error: "" });
  expect(v.last.text).toContain("demo");
  expect(v.last.text).toContain("Die Anmeldung ist umgebaut.");
  const [head, body] = mail.split("\r\n\r\n");
  expect(head).toContain("To: ich@example.com");
  const text = Buffer.from(body.replace(/\r\n\.\r\n$/, ""), "base64").toString();
  expect(text).toContain("Baue die Anmeldung um");
  expect(text).toMatch(/(Cost: \$|Kosten: )\d/);
}, 30000);
