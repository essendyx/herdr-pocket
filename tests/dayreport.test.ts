// Tagesrückblick (server/dayreport.ts): Einstellungen, Zeitplan, Inhalt, Darstellung, Versand
import { test, expect } from "bun:test";
import { buildDayReport, cleanDayReport, DayReporter, dayMsgs, dayPush, dayText, DEFAULT_DAY_REPORT, dueSlot, lastSlot, mergeDayReport, parsePoints, reportDay,
  type DayReport, type DaySource, type DayState } from "../server/dayreport.ts";
import type { SumMsg } from "../server/mcpsummary.ts";

const DASH = String.fromCharCode(8212);
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const FROM = at(25, 0), TO = at(26, 0);
const msg = (role: "user" | "assistant", text: string, t?: number): SumMsg => ({ role, text, ...(t ? { at: new Date(t).toISOString() } : {}) });
const src = (o: Partial<DaySource> & { chat?: SumMsg[] }): DaySource => ({ session: "s1", project: "shop", kind: "claude", title: "Kasse", status: "done", last: at(25, 12),
  msgs: async () => o.chat ?? [msg("user", "Baue die Kasse", at(25, 10)), msg("assistant", "Kasse gebaut. Tests grün.", at(25, 12))], ...o });
const costs = (m: Record<string, number> = {}, total = 0) => ({ total, bySession: new Map(Object.entries(m)), tokens: async () => 1200 });

test("Einstellungen: aus als Vorgabe, Ungültiges abgelehnt, kaputte Datei fällt auf die Vorgabe zurück", () => {
  expect(cleanDayReport({})).toEqual({ on: false, time: "21:00", channels: ["push"], email: "", tgChat: "", waChat: "" });
  expect(cleanDayReport({ on: "ja", time: "25:00", channels: ["fax", "email"], email: "kaputt" })).toEqual({ on: false, time: "21:00", channels: ["email"], email: "", tgChat: "", waChat: "" });
  expect(mergeDayReport(DEFAULT_DAY_REPORT, { on: true, time: "18:30", channels: ["email", "telegram"], email: "a@b.de; c@d.de" }))
    .toEqual({ on: true, time: "18:30", channels: ["telegram", "email"], email: "a@b.de, c@d.de", tgChat: "", waChat: "" });
  for (const b of [{ time: "9:00" }, { channels: ["fax"] }, { channels: "push" }, { email: "x" }, { on: true, channels: [] }]) expect(() => mergeDayReport(DEFAULT_DAY_REPORT, b)).toThrow();
});

test("Zeitplan: fällig ab der Uhrzeit, einmal je Tag, spät nur bis 6 Stunden, nachts zählt der Vortag", () => {
  const s = { ...DEFAULT_DAY_REPORT, on: true };
  expect(dueSlot(s, at(24, 21), at(25, 20, 59))).toBeNull();
  expect(dueSlot(s, at(24, 21), at(25, 21))).toBe(at(25, 21));
  expect(dueSlot(s, at(25, 21), at(25, 22))).toBeNull();
  expect(dueSlot(s, at(24, 21), at(26, 2))).toBe(at(25, 21));
  expect(dueSlot(s, at(24, 21), at(26, 7))).toBeNull();
  expect(dueSlot({ ...s, on: false }, 0, at(25, 21))).toBeNull();
  expect(lastSlot("23:59", at(26, 0, 1))).toBe(at(25, 23, 59));
  expect(reportDay(at(25, 21))).toBe(FROM);
  expect(reportDay(at(26, 0, 30))).toBe(FROM);
});

test("dayMsgs: nur der Tag, Auftrag von gestern davor, ohne Zeiten alles", () => {
  const a = msg("user", "alt", at(24, 9)), b = msg("assistant", "alt fertig", at(24, 10)), c = msg("assistant", "heute", at(25, 1)), d = msg("user", "morgen", at(26, 1));
  expect(dayMsgs([a, b, c, d], FROM, TO)).toEqual([a, c]);
  expect(dayMsgs([a, b], FROM, TO)).toEqual([]);
  expect(dayMsgs([msg("user", "x")], FROM, TO).length).toBe(1);
});

test("Bericht: KI je Agent, Auszug bei Fehler, Untätige und doppelte Sitzungen fehlen, Kosten", async () => {
  const asked: string[] = [];
  const r = await buildDayReport({
    sources: [
      src({}), src({ status: "ended", title: "doppelt" }),
      src({ session: "s2", project: "api", kind: "codex", status: "blocked", last: at(25, 13) }),
      src({ session: "s3", project: "alt", last: at(24, 12) }),
      src({ session: "s4", project: "nur-gestern", chat: [msg("user", "x", at(24, 9))] }),
    ],
    from: FROM, to: TO, now: at(25, 21), lang: "de", costs: costs({ s1: 1.5 }, 2),
    ask: async (s, _sys, user) => { asked.push(user); if (s.project === "api") throw new Error("weg"); return "TASK: Kasse bauen\nRESULT: Kasse " + DASH + " fertig\nOPEN: nichts"; },
  });
  expect(asked.length).toBe(2);
  expect(asked[0]).toContain("in German");
  expect(r.day).toBe("2026-12-25");
  expect(r.agents.map(a => a.project)).toEqual(["api", "shop"]);
  expect(r.agents[0]).toMatchObject({ task: "Baue die Kasse", result: "Kasse gebaut. Tests grün.", open: "Wartet auf deine Antwort.", tokens: 1200 });
  expect(r.agents[1]).toMatchObject({ task: "Kasse bauen", result: "Kasse, fertig", open: "", cost: 1.5 });
  const t = dayText(r, "de", true);
  expect(t).toContain("**Tagesrückblick, Freitag, 25. Dezember**");
  expect(t).toContain("2 Agents, 1 wartet auf dich, 2,00 $");
  expect(t).toContain("**shop** (Claude Code): Kasse\nAufgabe: Kasse bauen");
  expect(t).toContain("Kosten: 1.200 Token");
  expect(dayText(r, "en", false)).toContain("Daily review, Friday, December 25\n2 Agents, 1 waiting for you, $2.00");
  expect(dayText(r, "de", false)).not.toContain("**");
});

test("parsePoints: Markdown und leere Angaben, ohne Ergebnis unbrauchbar", () => {
  expect(parsePoints("**TASK:** A\n- RESULT: B\nOPEN: keine")).toEqual({ task: "A", result: "B", open: "" });
  expect(parsePoints("Alles gut")).toBeNull();
});

test("Push: gekürzt mit Rest", () => {
  const e = { project: "p", kind: "claude", title: "", status: "done", task: "", result: "x".repeat(90), open: "" };
  const p = dayPush({ day: "2026-12-25", at: 0, cost: 0, agents: Array.from({ length: 30 }, () => e) }, "de");
  expect(p.body.length).toBeLessThan(730);
  expect(p.body).toMatch(/\+ \d+ weitere$/);
});

const REPORT: DayReport = { day: "2026-12-25", at: 0, cost: 0, agents: [{ project: "p", kind: "claude", title: "", status: "done", task: "", result: "ok", open: "" }] };
function reporter(o: { now: number; on?: boolean; report?: DayReport; fail?: boolean }) {
  const c = { now: o.now, sent: [] as string[], saved: null as DayState | null, range: [] as number[], hold: false };
  const s = { ...DEFAULT_DAY_REPORT, on: o.on ?? true, channels: ["push", "email"] as ("push" | "email")[] };
  const send = (k: string) => async () => { if (o.fail && k === "email") throw new Error("Server weg"); c.sent.push(k); };
  const r = new DayReporter({ settings: () => s, state: { handled: at(24, 21) }, save: x => { c.saved = x; }, now: () => c.now, hold: () => c.hold,
    build: async (from, to) => { c.range = [from, to]; return o.report ?? REPORT; }, send: { push: send("push"), telegram: send("telegram"), email: send("email") } });
  return { r, c };
}
test("Ablauf: verschickt einmal über die gewählten Kanäle, ein Fehler hält den anderen nicht auf", async () => {
  const { r, c } = reporter({ now: at(25, 21), fail: true });
  c.hold = true; await r.tick(); expect(c.sent).toEqual([]);
  c.hold = false; await r.tick(); await r.tick();
  expect(c.sent).toEqual(["push"]);
  expect(c.range).toEqual([FROM, at(25, 21) + 1]);
  expect(c.saved!.sent).toEqual([{ channel: "push" }, { channel: "email", error: "Server weg" }]);
  c.now = at(26, 21); await r.tick();
  expect(c.sent).toEqual(["push", "push"]);
});
test("Ablauf: aus heißt nichts, leerer Tag verschickt nichts, spätes Einschalten holt nicht nach", async () => {
  const off = reporter({ now: at(25, 21), on: false }); await off.r.tick(); expect(off.c.saved).toBeNull();
  const empty = reporter({ now: at(25, 21), report: { ...REPORT, agents: [] } }); await empty.r.tick();
  expect(empty.c.sent).toEqual([]); expect(empty.c.saved!.report!.agents).toEqual([]);
  const late = reporter({ now: at(25, 22) }); late.r.rearm(); await late.r.tick(); expect(late.c.sent).toEqual([]);
});
