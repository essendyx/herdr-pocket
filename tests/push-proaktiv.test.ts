// Proaktive Push-Mitteilungen: Ruhezeit nach Wunsch, Projekt stumm, Entprellen, Freigabe mit Frage und Antwort-Knöpfen
import { test, expect } from "bun:test";
import { shouldNotify, inQuiet, quietHours, PushDebounce, blockedPayload, pushActions, type PushDialog } from "../server/push.ts";
import { quietNow } from "../server/waechter.ts";
import { DEFAULT_SETTINGS, type Settings } from "../server/store.ts";

const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m);
const S = (o: Partial<Settings> & { notify?: any } = {}): Settings => ({ ...DEFAULT_SETTINGS, ...o, notify: { blocked: true, done: true, working: false, ...o.notify } });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const DLG: PushDialog = { hash: "h1", kind: "permission", title: "Bash command", question: "Do you want to proceed?", detail: "git push origin main", options: ["Yes", "Yes, and don't ask again", "No"], freeText: null };

test("Ruhezeit: ohne Angabe 22 bis 7, eigene Zeiten auch über Mitternacht und am Tag", () => {
  expect(quietHours({})).toEqual({ from: 22, to: 7 });
  expect(inQuiet(S(), at(23))).toBe(true);
  expect(inQuiet(S(), at(7))).toBe(false);
  const night = S({ quietFrom: 20, quietTo: 6 });
  expect(inQuiet(night, at(20))).toBe(true);
  expect(inQuiet(night, at(5, 59))).toBe(true);
  expect(inQuiet(night, at(6))).toBe(false);
  const day = S({ quietFrom: 12, quietTo: 14 });
  expect(inQuiet(day, at(13))).toBe(true);
  expect(inQuiet(day, at(23))).toBe(false);
  // Schalter aus oder Beginn gleich Ende: keine Ruhezeit
  expect(inQuiet(S({ quiet: false }), at(23))).toBe(false);
  expect(inQuiet(S({ quietFrom: 8, quietTo: 8 }), at(8))).toBe(false);
  // Unsinnige Werte fallen auf den Standard zurück
  expect(quietHours({ quietFrom: 25, quietTo: -1 })).toEqual({ from: 22, to: 7 });
});

test("Ruhezeit gilt auch für den Hänger-Wächter", () => {
  expect(quietNow(S({ quietFrom: 12, quietTo: 14 }), at(13), false)).toBe(true);
  expect(quietNow(S({ quietFrom: 12, quietTo: 14 }), at(23), false)).toBe(false);
});

test("Freigaben kommen in der Ruhezeit, mit quietAll nicht mehr", () => {
  expect(shouldNotify("blocked", S(), at(23))).toBe(true);
  expect(shouldNotify("blocked", S({ quietAll: true }), at(23))).toBe(false);
  expect(shouldNotify("blocked", S({ quietAll: true }), at(12))).toBe(true);
  expect(shouldNotify("done", S({ quietFrom: 12, quietTo: 14 }), at(13))).toBe(false);
});

test("Projekt stumm: gar nichts, auch keine Freigabe", () => {
  expect(shouldNotify("blocked", S(), at(12), false, true)).toBe(false);
  expect(shouldNotify("done", S(), at(12), false, true)).toBe(false);
  // Agent stumm bleibt wie bisher: Freigaben kommen
  expect(shouldNotify("blocked", S(), at(12), true, false)).toBe(true);
});

test("Freigabe: Projekt im Titel, Agent-Titel, Befehl und Frage im Text, Knöpfe Ja und Nein", () => {
  const p = blockedPayload({ id: "w1:p1", project: "app", title: "Release bauen" }, DLG, "de");
  expect(p.title).toBe("app wartet auf dich");
  expect(p.body).toBe("Release bauen\nBash command\ngit push origin main\nDo you want to proceed?");
  expect(p.hash).toBe("h1");
  expect(p.actions).toEqual([{ action: "opt:1", title: "Yes" }, { action: "opt:3", title: "No" }]);
  expect(p.status).toBe("blocked");
});

test("Freigabe: Agent-Titel gleich Projekt steht nicht doppelt, Markdown wird entfernt", () => {
  const p = blockedPayload({ id: "w1:p1", project: "app", title: "app" }, { ...DLG, question: "**Weiter?**" }, "de");
  expect(p.body).toBe("Bash command\ngit push origin main\nWeiter?");
});

test("Freigabe: gekürzter Befehl heißt keine Knöpfe, damit niemand blind freigibt", () => {
  const long = { ...DLG, detail: "rm -rf build && " + "x".repeat(200) + " && rm -rf /" };
  const p = blockedPayload({ id: "w1:p1", project: "app", title: "t" }, long, "de");
  expect(p.body).toContain("…");
  expect(p.actions).toBeUndefined();
  expect(p.hash).toBeUndefined();
});

test("Freigabe: Einstellungen ask und buttons", () => {
  const off = blockedPayload({ id: "w1:p1", project: "app", title: "geheim" }, DLG, "de", false);
  expect(off.body).toBe("Freigabe nötig");
  expect(JSON.stringify(off)).not.toContain("geheim");
  expect(off.actions).toBeUndefined();
  const noBtn = blockedPayload({ id: "w1:p1", project: "app", title: "t" }, DLG, "de", true, false);
  expect(noBtn.body).toContain("git push origin main");
  expect(noBtn.actions).toBeUndefined();
});

test("Freigabe ohne erkennbaren Dialog: Agent-Titel und Freigabe nötig, englisch übersetzt", () => {
  expect(blockedPayload({ id: "w1:p1", project: "app", title: "Login" }, null, "en").body).toBe("Login\nApproval needed");
  expect(blockedPayload({ id: "w1:p1", project: "app", title: "" }, null, "en").body).toBe("Approval needed");
});

test("Antwort-Knöpfe: Fragen mit vielen Optionen, Mehrfachauswahl und getippte Antworten bekommen keine", () => {
  const q: PushDialog = { hash: "q", kind: "question", title: "", question: "Welche Datenbank?", detail: "", options: ["Postgres", "SQLite", "MySQL", "Type something."], freeText: 4 };
  expect(pushActions(q)).toEqual([]);
  expect(pushActions({ ...q, options: ["Ja", "Nein", "Type something."], freeText: 3 })).toEqual([{ action: "opt:1", title: "Ja" }, { action: "opt:2", title: "Nein" }]);
  expect(pushActions({ ...q, options: ["A", "B"], freeText: null, multi: true })).toEqual([]);
  expect(pushActions({ ...q, options: ["A", "B"], freeText: null, input: true })).toEqual([]);
  expect(pushActions(null)).toEqual([]);
  // Lange Beschriftung wird gekürzt
  expect(pushActions({ ...DLG, options: ["Yes, " + "x".repeat(80), "No"] })[0].title.length).toBe(40);
});

test("Entprellen: kurzes Hin und Her schickt nichts, stehender Zustand genau einmal", async () => {
  const sent: string[] = [];
  const d = new PushDebounce({ blocked: 20, done: 40 });
  d.schedule("p1", "done", () => { sent.push("done"); return ""; });
  await sleep(10);
  d.cancel("p1");                 // gleich wieder am Arbeiten
  await sleep(60);
  expect(sent).toEqual([]);
  d.schedule("p1", "done", () => { sent.push("done"); return ""; });
  expect(d.pending("p1")).toBe(true);
  await sleep(60);
  expect(sent).toEqual(["done"]);
  expect(d.pending("p1")).toBe(false);
});

test("Entprellen: dieselbe Freigabe kurz danach nicht noch einmal, eine neue schon", async () => {
  let now = 1_000;
  const d = new PushDebounce({ blocked: 5 }, 45_000, () => now);
  const sent: string[] = [];
  const fire = (key: string) => () => { if (d.recent("p1", "blocked", key)) return null; sent.push(key); return key; };
  d.schedule("p1", "blocked", fire("h1")); await sleep(20);
  d.schedule("p1", "blocked", fire("h1")); await sleep(20);
  expect(sent).toEqual(["h1"]);
  d.schedule("p1", "blocked", fire("h2")); await sleep(20);
  expect(sent).toEqual(["h1", "h2"]);
  now += 60_000;
  d.schedule("p1", "blocked", fire("h2")); await sleep(20);
  expect(sent).toEqual(["h1", "h2", "h2"]);
  // Geschlossene Agents vergisst er
  d.forget(new Set());
  expect(d.recent("p1", "blocked", "h2")).toBe(false);
});

test("Entprellen: fire liefert null (Zustand schon anders), dann zählt es nicht als gesendet", async () => {
  const d = new PushDebounce({ done: 5 });
  d.schedule("p1", "done", () => null); await sleep(20);
  expect(d.recent("p1", "done", "")).toBe(false);
});
