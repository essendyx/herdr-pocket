import { test, expect } from "bun:test";
import { usageView, usageFor, sendAt, UsageTracker } from "../server/usage.ts";

const raw = { at: 1000, rate_limits: { five_hour: { used_percentage: 23.5, resets_at: 5000 }, seven_day: { used_percentage: 41.2, resets_at: 90000 } } };

test("rechnet beide Fenster in gerundete Prozent und Reset-Zeit in Millisekunden um", () => {
  expect(usageView(raw, 2000)).toEqual({ at: 1000000, five: { pct: 24, resetsAt: 5000000 }, week: { pct: 41, resetsAt: 90000000 } });
});

test("abgelaufenes Fenster fällt weg, fehlende Daten ergeben null", () => {
  expect(usageView(raw, 6000)).toEqual({ at: 1000000, five: null, week: { pct: 41, resetsAt: 90000000 } });
  expect(usageView(null, 2000)).toBeNull();
  expect(usageView({ at: 1, rate_limits: {} }, 2000)).toBeNull();
  expect(usageView({ at: 1, rate_limits: { five_hour: { used_percentage: "x" } } } as any, 2000)).toBeNull();
});

test("limitAlerts: je Fenster und Schwelle (80, 95 Prozent) genau eine Meldung bis zum Zurücksetzen", async () => {
  const { limitAlerts } = await import("../server/usage.ts");
  const T = 1_800_000_000_000, NEXT = T + 5 * 3600_000;
  const u = (p5: number, pw: number) => ({ at: 0, five: { pct: p5, resetsAt: T }, week: { pct: pw, resetsAt: T + 7 * 86_400_000 } });
  let r = limitAlerts(u(50, 10), []);
  expect(r.alerts).toEqual([]);
  r = limitAlerts(u(82, 10), r.sent);
  expect(r.alerts.map(a => [a.win, a.threshold])).toEqual([["five", 80]]);
  r = limitAlerts(u(85, 10), r.sent);
  expect(r.alerts).toEqual([]);
  r = limitAlerts(u(97, 96), r.sent);
  expect(r.alerts.map(a => [a.win, a.threshold])).toEqual([["five", 95], ["week", 95]]);
  // neues Fenster (anderes resetsAt): wieder melden, alte Einträge fallen weg
  r = limitAlerts({ at: 0, five: { pct: 81, resetsAt: NEXT }, week: null }, r.sent);
  expect(r.alerts.map(a => a.threshold)).toEqual([80]);
  expect(r.sent.every(k => k.includes(String(NEXT)))).toBe(true);
});

test("sendAt: fester Zeitpunkt, nach dem Zurücksetzen eines Fensters, sonst sofort", () => {
  const { sendAt } = require("../server/usage.ts");
  const now = 1_000_000;
  const u = { at: now, five: { pct: 100, resetsAt: now + 3_600_000 }, week: { pct: 40, resetsAt: now + 86_400_000 } };
  expect(sendAt({}, u, now)).toBeUndefined();
  expect(sendAt({ afterReset: "five" }, u, now)).toBe(now + 3_600_000 + 60_000);
  expect(sendAt({ afterReset: "week" }, u, now)).toBe(now + 86_400_000 + 60_000);
  expect(sendAt({ at: now + 5000 }, u, now)).toBe(now + 5000);
  expect(() => sendAt({ at: now - 1 }, u, now)).toThrow("Zeitpunkt");
  expect(() => sendAt({ at: now + 40 * 86_400_000 }, u, now)).toThrow("Zeitpunkt");
  expect(() => sendAt({ afterReset: "five" }, null, now)).toThrow("Limit");
  expect(() => sendAt({ afterReset: "five" }, { ...u, five: { pct: 10, resetsAt: now - 5 } }, now)).toThrow("Limit");
});

test("usageFor: jede Agent-Art ihr eigenes Abo, Senden nach dem Zurücksetzen auch für Codex", () => {
  const now = 1_700_000_000_000;
  const claude = { at: now, five: { pct: 50, resetsAt: now + 3600_000 }, week: null };
  const codex = { at: now, five: { pct: 90, resetsAt: now + 7200_000 }, week: { pct: 10, resetsAt: now + 86_400_000 } };
  const src = { claude: () => claude, codex: () => codex };
  expect(usageFor("claude", src)).toBe(claude);
  expect(usageFor(undefined, src)).toBe(claude);
  expect(usageFor("codex", src)).toBe(codex);
  expect(usageFor("opencode", src)).toBeNull();
  expect(sendAt({ afterReset: "five" }, usageFor("codex", src), now)).toBe(now + 7200_000 + 60_000);
  expect(sendAt({ afterReset: "week" }, usageFor("codex", src), now)).toBe(now + 86_400_000 + 60_000);
  expect(() => sendAt({ afterReset: "five" }, usageFor("opencode", src), now)).toThrow();
});

test("limitAlerts: schwankender Zeitpunkt des Zurücksetzens (Codex, ein paar Sekunden) ist dasselbe Fenster, keine zweite Warnung", async () => {
  const { limitAlerts } = await import("../server/usage.ts");
  const t = 1_796_309_580_000;
  const r1 = limitAlerts({ at: 0, five: { pct: 85, resetsAt: t }, week: null }, []);
  expect(r1.alerts.length).toBe(1);
  const r2 = limitAlerts({ at: 0, five: { pct: 86, resetsAt: t + 3000 }, week: null }, r1.sent);
  expect(r2.alerts.length).toBe(0);
  const r3 = limitAlerts({ at: 0, five: { pct: 96, resetsAt: t + 4000 }, week: null }, r2.sent);
  expect(r3.alerts.map(a => a.threshold)).toEqual([95]);
  // Nächstes Fenster (5 Stunden später): wieder eine Warnung
  const r4 = limitAlerts({ at: 0, five: { pct: 85, resetsAt: t + 5 * 3600_000 }, week: null }, r3.sent);
  expect(r4.alerts.length).toBe(1);
});

test("keepHigher: im selben Fenster zählt der höchste Stand, neues Fenster gilt sofort", async () => {
  const { keepHigher } = await import("../server/usage.ts");
  const now = 1_000_000;
  const u = (five: number, fiveAt: number, week = 1) => ({ at: now, five: { pct: five, resetsAt: fiveAt }, week: { pct: week, resetsAt: now + 9e8 } });
  // Ruhende Sitzung schreibt ihren alten Stand (4 %) nach der aktiven (9 %): bleibt bei 9
  expect(keepHigher(u(9, now + 5000), u(4, now + 5000), now)!.five!.pct).toBe(9);
  expect(keepHigher(u(4, now + 5000), u(9, now + 5000), now)!.five!.pct).toBe(9);
  // Codex: Zeitpunkt mit ein paar Sekunden Abweichung ist dasselbe Fenster
  expect(keepHigher(u(9, now + 5000), u(4, now + 8000), now)!.five!.pct).toBe(9);
  // Neues Fenster (nach dem Zurücksetzen): der neue, niedrige Wert gilt
  expect(keepHigher(u(90, now + 5000), u(2, now + 5000 + 5 * 3600_000), now)!.five!.pct).toBe(2);
  // Abgelaufenes altes Fenster ohne neuen Wert: fällt weg
  expect(keepHigher(u(90, now - 1), { at: now, five: null, week: null }, now)?.five ?? null).toBeNull();
  expect(keepHigher(null, u(3, now + 5000), now)!.five!.pct).toBe(3);
});

// Stände einzelner Sitzungen in der Reihenfolge, in der die Statuszeile sie schreibt
const MIN = 60_000, T0 = 1_800_000_000_000, WEEK = T0 + 3 * 86_400_000;
const track = (state?: any) => {
  const t = new UsageTracker(state); let now = T0;
  return { t, wait: (min: number) => { now += min * MIN; }, say: (tp: string, pct: number, resetsAt = WEEK) => t.take({ at: now, five: null, week: { pct, resetsAt } }, tp, now)?.week?.pct };
};

test("Abo-Anzeige springt nicht: geweckte Sitzung meldet erst ihren alten Stand, dann den neuen", () => {
  const { say, wait } = track();
  expect(say("alt", 61)).toBe(61); expect(say("neu", 78)).toBe(78); wait(120); expect(say("neu", 80)).toBe(80);
  // Nachricht an die ruhende Sitzung: Verlauf frisch geschrieben, Wert noch von vorhin
  wait(60); expect(say("alt", 61)).toBe(80); expect(say("alt", 80)).toBe(80); expect(say("alt", 81)).toBe(81);
  // Unbekannte Sitzung (nach App-Neustart, /clear) mit altem Stand, parallele Anfragen überholen sich
  expect(say("fremd", 55)).toBe(81); expect(say("neu", 82)).toBe(82); expect(say("neu", 81)).toBe(82); expect(say("", 40)).toBe(82); expect(say("", 30)).toBe(82);
});

test("Limit von Anthropic zurückgesetzt: neuer Stand gilt, alte Stände heben ihn nicht wieder an", () => {
  const { t, say, wait } = track();
  say("a", 93); say("b", 92); wait(5);
  expect(say("a", 61)).toBe(61); expect(say("b", 92)).toBe(61); expect(say("c", 93)).toBe(61); expect(say("a", 62)).toBe(62); expect(say("b", 62)).toBe(62); expect(say("b", 64)).toBe(64);
  // Auch nach einem Neustart der App
  const n = track(JSON.parse(JSON.stringify(t.state))); expect(n.say("c", 93)).toBe(64); expect(n.say("b", 64)).toBe(64); expect(n.say("b", 65)).toBe(65);
  // Nur eine neue Sitzung aktiv: gilt, sobald sich ihr Wert ändert und der höchste Stand lange feststeht
  const m = track(); m.say("a", 93); m.wait(60); expect(m.say("x", 4)).toBe(93); expect(m.say("x", 5)).toBe(5); expect(m.say("a", 93)).toBe(5);
});

test("Fensterwechsel: das neue gilt sofort, ruhende Sitzungen holen das alte nicht zurück, Abgelaufenes fällt weg", () => {
  const { t, say } = track(); const next = WEEK + 7 * 86_400_000;
  say("a", 93); expect(say("b", 2, next)).toBe(2); expect(say("a", 93)).toBe(2); expect(say("b", 3, next)).toBe(3);
  expect(t.take(null, "", next - 1)!.week!.pct).toBe(3); expect(t.take(null, "", next + 1)).toBeNull();
});
