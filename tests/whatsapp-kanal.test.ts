// WhatsApp als Kanal für App-Meldungen: Formatierung, Aufträge und die Wege am echten Server. Der WhatsApp-Prozess läuft
// ungekoppelt mit einer vorbereiteten Datenbank, gesendet wird nichts. Namen und Nummern sind erfunden.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "path";
import { appServer } from "./helpers/app.ts";
import { jobPrompt, mdToWhatsapp, validateJob, whatsappParts } from "../server/jobs.ts";
import { scheduleBody } from "../server/mcpjobs.ts";
import { WaStore } from "../server/whatsapp/store.ts";

test("Markdown in WhatsApp-Zeichen, Links mit Adresse, Tabellen als Liste, Länge begrenzt", () => {
  expect(mdToWhatsapp("# Titel\n**fett** und *kursiv*, ~~weg~~ `a<b`\n- [Seite](https://a.de/x?b=1&c=2)\nhttps://www.b.de/y")).toBe("*Titel*\n*fett* und _kursiv_, ~weg~ `a<b`\n• Seite: https://a.de/x?b=1&c=2\nhttps://www.b.de/y");
  expect(mdToWhatsapp("| Ort | Preis |\n|---|---|\n| Köln | 5 |")).toBe("• *Köln* · 5");
  expect(whatsappParts("kurz")).toEqual(["kurz"]);
  const long = whatsappParts("Zeile mit Text\n".repeat(3000));
  expect(long.length).toBe(5); expect(long.every(p => p.length <= 4000)).toBe(true); expect(long[4]).toContain("gekürzt");
});

test("Auftrag: Feld, Prüfung, Formathinweis; Fernsteuerung nimmt nur freigeschaltete Ziele, auch per Name", () => {
  const b = { name: "A", prompt: "x", cwd: "/tmp", cron: "0 7 * * *" };
  expect(validateJob(b)).toMatchObject({ whatsapp: false, waChat: "" });
  const j = validateJob({ ...b, whatsapp: true, waChat: "c_aaaa1111" }); expect(j).toMatchObject({ whatsapp: true, waChat: "c_aaaa1111" });
  expect(validateJob({ name: "B" }, j)).toMatchObject({ whatsapp: true, waChat: "c_aaaa1111" });
  expect(() => validateJob({ ...b, waChat: "+4915550001" })).toThrow("WhatsApp-Gruppe ist ungültig");
  expect(jobPrompt(j)).toContain("als WhatsApp-Nachricht"); expect(jobPrompt({ ...j, telegram: true })).toContain("als Telegram- und WhatsApp-Nachricht");
  const o = { partial: true, projects: [], root: "/r", engines: ["claude"], telegram: { ready: false, groups: [] }, whatsapp: { on: true, ready: true, groups: [{ id: "c_aaaa1111", title: "Familie" }] } };
  expect(scheduleBody({ whatsapp: true, whatsapp_group: "familie" }, o)).toEqual({ body: { whatsapp: true, waChat: "c_aaaa1111" }, warnings: [] });
  expect(() => scheduleBody({ whatsapp_group: "Fremde" }, o)).toThrow("not one of the WhatsApp targets");
});

const DAY = "/api/settings/day-report", DISK = "/api/settings/disk-alert", WA = "/api/settings/whatsapp";
let a = "", b = "";
const t = appServer({ kinds: ["claude"], before(home) {
  const s = new WaStore(join(home, "state", "whatsapp"));
  a = s.ensureChat("1-1@g.us", { name: "Familie" }).id; b = s.ensureChat("1-2@g.us", { name: "Alfred" }).id; s.ensureChat("1-3@g.us", { name: "Fremd" });
  s.db.query("UPDATE chats SET notify=1 WHERE id IN (?,?)").run(a, b); s.setMeta("notify_def", b); s.close();
} });
beforeAll(() => t.start()); afterAll(() => t.stop());

test("Echter Server: Ziele, Kanalwahl, Schutz beim Entfernen und Ausschalten", async () => {
  expect((await t.api("PUT", DAY, { channels: ["whatsapp"] })).status).toBe(409);
  await t.api("PUT", "/api/whatsapp", { on: true });
  for (let i = 0; i < 100 && !(await t.api("GET", WA)).body.groups.length; i++) await Bun.sleep(50);
  expect((await t.api("GET", WA)).body).toEqual({ on: true, groups: [{ id: b, title: "Alfred" }, { id: a, title: "Familie" }], chat: b, sys: false });
  expect((await t.api("PUT", DAY, { on: true, channels: ["push", "whatsapp"], waChat: a })).body).toMatchObject({ waChat: a, ready: { whatsapp: true }, wa: { on: true, def: b } });
  expect((await t.api("PUT", DAY, { waChat: "1-1@g.us" })).status).toBe(400);
  // Nicht gekoppelt: die Meldung scheitert sichtbar, der Rest läuft weiter
  expect((await t.api("POST", WA + "/test", { chat: a })).status).toBe(409);
  expect((await t.api("PUT", DISK, { channels: ["whatsapp"] })).status).toBe(200);
  expect((await t.api("POST", DISK + "/test", {})).body.last.sent).toEqual([{ channel: "whatsapp", error: "WhatsApp ist gerade nicht verbunden" }]);
  // Senden und Verwalten der Ziele geht nicht über den allgemeinen Weg der App
  for (const op of ["notify", "target-remove", "sys"]) expect((await t.api("POST", "/api/whatsapp/" + op, { chat: a, parts: ["x"] })).status).toBe(404);
  // In Benutzung: weder Gruppe noch WhatsApp verschwindet still
  expect((await t.api("DELETE", WA + "/groups/" + a, {})).status).toBe(409);
  expect((await t.api("PUT", "/api/whatsapp", { on: false })).status).toBe(409); expect((await t.api("PUT", "/api/settings/features", { whatsapp: false })).status).toBe(409);
  await t.api("PUT", DAY, { channels: ["push"] }); await t.api("PUT", DISK, { channels: ["push"] });
  expect((await t.api("DELETE", WA + "/groups/" + b, {})).status).toBe(409);
  expect((await t.api("PUT", WA, { chat: a, sys: true })).body).toMatchObject({ chat: a, sys: true });
  expect((await t.api("DELETE", WA + "/groups/" + a, { next: b })).body).toMatchObject({ groups: [{ id: b }], chat: b });
  expect((await t.api("GET", DAY)).body.waChat).toBe("");
  const job = (await t.api("POST", "/api/jobs", { name: "Morgen", prompt: "x", cwd: t.home, cron: "0 7 * * *", whatsapp: true, waChat: b })).body;
  expect(job).toMatchObject({ whatsapp: true, waChat: b }); expect((await t.api("GET", "/api/jobs")).body.wa.groups).toEqual([{ id: b, title: "Alfred" }]);
  expect((await t.api("DELETE", WA + "/groups/" + b, {})).status).toBe(409); expect((await t.api("PUT", "/api/whatsapp", { on: false })).status).toBe(409);
  await t.api("DELETE", "/api/jobs/" + job.id);
  expect((await t.api("PUT", "/api/whatsapp", { on: false })).body).toEqual({ on: false });
}, 30_000);
