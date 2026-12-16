// Budget-Warnung je Agent (server/weekshare.ts): Anteil einer Sitzung am Wochenlimit schätzen, einmal je Sitzung und Schwelle warnen
import { test, expect } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { shareStep, dueWarnings, prune, emptyShare, weekWarnOf, sharePayload, loadShare, WeekShare, SHARE_TTL, type Worker, type WeekShareDeps } from "../server/weekshare.ts";
import type { Usage } from "../server/usage.ts";
import type { Agent } from "../server/model.ts";

const RESET = Date.UTC(2026, 11, 20, 8);
const week = (pct: number, resetsAt = RESET): Usage => ({ at: 0, five: null, week: { pct, resetsAt } });
const w = (key: string, measure: number | null, working = true): Worker => ({ key, pane: "p-" + key, project: "proj-" + key, working, measure });
const share = (st: ReturnType<typeof emptyShare>, key: string) => st.sess.find(s => s.key === key)!.share;

test("weekWarnOf: Vorgabe 5, Aus und erlaubte Stufen", () => {
  expect(weekWarnOf({})).toBe(5);
  expect(weekWarnOf({ weekWarn: 0 })).toBe(0);
  expect(weekWarnOf({ weekWarn: 10 })).toBe(10);
  expect(weekWarnOf({ weekWarn: 7 })).toBe(5);
});

test("shareStep Kosten: Anstieg des Wochenwerts nach den Kosten seit dem letzten Anstieg verteilt", () => {
  const st = emptyShare();
  // Erster Blick: Ausgangsstand, noch nichts verteilt
  shareStep(st, "claude", "cost", week(40), "acc", [w("a", 10), w("b", 5)], 0, 1);
  expect(st.kinds.claude).toEqual({ pct: 40, resetsAt: RESET, acct: "acc" });
  // a kostet 3 $ mehr, b 1 $: der Anstieg um 4 Punkte geht 3:1
  shareStep(st, "claude", "cost", week(40), "acc", [w("a", 13), w("b", 6)], 15_000, 2);
  shareStep(st, "claude", "cost", week(44), "acc", [w("a", 13), w("b", 6)], 15_000, 3);
  expect(share(st, "a")).toBeCloseTo(3);
  expect(share(st, "b")).toBeCloseTo(1);
  // Danach nur a: der nächste Punkt gehört ganz a
  shareStep(st, "claude", "cost", week(45), "acc", [w("a", 14), w("b", 6)], 15_000, 4);
  expect(share(st, "a")).toBeCloseTo(4);
  expect(share(st, "b")).toBeCloseTo(1);
  // Anstieg ohne Arbeit einer Sitzung der App (etwa im Browser): niemandem zugerechnet
  shareStep(st, "claude", "cost", week(50), "acc", [w("a", 14), w("b", 6)], 15_000, 5);
  expect(share(st, "a")).toBeCloseTo(4);
  // Unbekannte Kosten zählen nicht, der alte Stand bleibt
  shareStep(st, "claude", "cost", week(50), "acc", [w("a", null)], 15_000, 6);
  expect(st.sess.find(s => s.key === "a")!.last).toBe(14);
});

test("shareStep: neues Wochenfenster oder anderes Konto beginnt bei 0, Rückgang setzt nur den Ausgangsstand", () => {
  const st = emptyShare();
  shareStep(st, "claude", "cost", week(10), "acc", [w("a", 0)], 0, 1);
  shareStep(st, "claude", "cost", week(16), "acc", [w("a", 2)], 15_000, 2);
  expect(share(st, "a")).toBeCloseTo(6);
  // Abweichung von ein paar Minuten beim Zurücksetzen: dasselbe Fenster
  shareStep(st, "claude", "cost", week(17, RESET + 60_000), "acc", [w("a", 3)], 15_000, 3);
  expect(share(st, "a")).toBeCloseTo(7);
  // Neues Fenster
  shareStep(st, "claude", "cost", week(1, RESET + 7 * 86_400_000), "acc", [w("a", 4)], 15_000, 4);
  expect(share(st, "a")).toBe(0);
  shareStep(st, "claude", "cost", week(3, RESET + 7 * 86_400_000), "acc", [w("a", 5)], 15_000, 5);
  expect(share(st, "a")).toBeCloseTo(2);
  // Anderes Konto
  shareStep(st, "claude", "cost", week(30, RESET + 7 * 86_400_000), "other", [w("a", 6)], 15_000, 6);
  expect(share(st, "a")).toBe(0);
  // Rückgang im selben Fenster (sollte nicht vorkommen): neuer Ausgangsstand, Anteil bleibt
  shareStep(st, "claude", "cost", week(32, RESET + 7 * 86_400_000), "other", [w("a", 7)], 15_000, 7);
  shareStep(st, "claude", "cost", week(31, RESET + 7 * 86_400_000), "other", [w("a", 8)], 15_000, 8);
  expect(share(st, "a")).toBeCloseTo(2);
  expect(st.kinds.claude.pct).toBe(31);
});

test("shareStep Zeit (Codex): Gewicht ist die Arbeitszeit, Lücken höchstens 2 Minuten, Arten getrennt", () => {
  const st = emptyShare();
  shareStep(st, "codex", "time", week(20), "x", [w("c1", null), w("c2", null)], 0, 1);
  shareStep(st, "codex", "time", week(20), "x", [w("c1", null, true), w("c2", null, false)], 60_000, 2);
  shareStep(st, "codex", "time", week(20), "x", [w("c1", null, true), w("c2", null, true)], 3_600_000, 3);
  // c1: 1 + 2 Minuten, c2: 2 Minuten (die Stunde Lücke zählt nur 2 Minuten)
  shareStep(st, "codex", "time", week(25), "x", [w("c1", null, false), w("c2", null, false)], 15_000, 4);
  expect(share(st, "c1")).toBeCloseTo(3);
  expect(share(st, "c2")).toBeCloseTo(2);
  // Claude-Anstieg berührt Codex-Sitzungen nicht
  shareStep(st, "claude", "cost", week(1), "acc", [w("k", 0)], 0, 5);
  shareStep(st, "claude", "cost", week(9), "acc", [w("k", 1)], 15_000, 6);
  expect(share(st, "k")).toBeCloseTo(8);
  expect(share(st, "c1")).toBeCloseTo(3);
  // Ohne Wochenwert (Abo-Anzeige aus): nichts verteilt
  shareStep(st, "codex", "time", null, "x", [w("c1", null, true)], 15_000, 7);
  expect(share(st, "c1")).toBeCloseTo(3);
});

test("dueWarnings und prune: nur laufende Sitzungen, je Schwelle einmal, Aus ohne Warnung, alte fallen weg", () => {
  const st = emptyShare();
  st.sess.push({ key: "a", kind: "claude", pane: "p", project: "shop", share: 5.4, last: 0, pend: 0, warned: [], seenAt: 0 },
    { key: "b", kind: "claude", pane: "q", project: "blog", share: 9, last: 0, pend: 0, warned: [5], seenAt: SHARE_TTL },
    { key: "c", kind: "claude", pane: "r", project: "api", share: 1, last: 0, pend: 0, warned: [], seenAt: SHARE_TTL });
  expect(dueWarnings(st, 5, new Set(["a", "b", "c"])).map(s => s.key)).toEqual(["a"]);
  expect(dueWarnings(st, 5, new Set(["b", "c"]))).toEqual([]);
  expect(dueWarnings(st, 2, new Set(["a", "b", "c"])).map(s => s.key)).toEqual(["a", "b"]);
  expect(dueWarnings(st, 0, new Set(["a"]))).toEqual([]);
  prune(st, SHARE_TTL + 1);
  expect(st.sess.map(s => s.key)).toEqual(["b", "c"]);
});

test("sharePayload: Titel mit Schwelle, Text mit geschätztem Anteil und Gesamtwert, deutsch und englisch", () => {
  const s = { key: "a", kind: "claude", pane: "w1:p1", project: "shop", share: 5.43, last: 0, pend: 0, warned: [], seenAt: 0 };
  expect(sharePayload(s, 62, 5, "de")).toEqual({ title: "shop: 5 % des Wochenlimits", body: "Diese Sitzung hat etwa 5,4 % des Claude-Wochenlimits verbraucht (insgesamt 62 %).", pane: "w1:p1" });
  const en = sharePayload({ ...s, kind: "codex", share: 12.6 }, 70, 10, "en");
  expect(en.title).toBe("shop: 10 % of the weekly limit");
  expect(en.body).toBe("This session has used about 13 % of the Codex weekly limit (70 % in total).");
});

// Ablauf mit Attrappen: Push während der Agent arbeitet, nur einmal, Ruhezeit holt nach, Stand überlebt einen Neustart
function setup(dir = mkdtempSync(join(tmpdir(), "weekshare-"))) {
  const agent = (id: string, sid: string, status: Agent["status"] = "working", kind = "claude") => ({ id, sessionId: sid, kind, status, project: "proj-" + id, title: "", cwd: "/x" }) as unknown as Agent;
  const env = {
    agents: [agent("w1:p1", "s1"), agent("w1:p2", "s2", "idle")] as Agent[],
    pct: 30, cost: { s1: 0, s2: 0 } as Record<string, number>, threshold: 5, quiet: false,
    pushes: [] as any[], logs: [] as string[], costCalls: [] as string[],
  };
  const d: WeekShareDeps = {
    agents: () => env.agents,
    usage: kind => kind === "claude" ? week(env.pct) : null,
    acct: () => "acc",
    cost: async a => { env.costCalls.push(a.sessionId!); return env.cost[a.sessionId!] ?? null; },
    threshold: () => env.threshold,
    quiet: () => env.quiet,
    notify: async p => { env.pushes.push(p); },
    lang: () => "de",
    log: (_a, t) => env.logs.push(t),
    dir,
  };
  return { env, d, dir, agent };
}

test("WeekShare: Push, sobald eine Sitzung die Schwelle erreicht, je Sitzung und Schwelle nur einmal", async () => {
  const { env, d, dir } = setup();
  const ws = new WeekShare(d);
  let t = 1_000_000;
  await ws.tick(t);
  // Nur der arbeitende Agent wird nach Kosten gefragt
  expect(env.costCalls).toEqual(["s1"]);
  env.cost.s1 = 4; await ws.tick(t += 30_000);
  env.pct = 33; await ws.tick(t += 30_000);
  expect(env.pushes).toEqual([]);
  expect(ws.shareOf("s1")).toBe(3);
  env.cost.s1 = 6; await ws.tick(t += 30_000);
  env.pct = 35; await ws.tick(t += 30_000);
  expect(env.pushes).toEqual([{ title: "proj-w1:p1: 5 % des Wochenlimits", body: "Diese Sitzung hat etwa 5 % des Claude-Wochenlimits verbraucht (insgesamt 35 %).", pane: "w1:p1" }]);
  expect(env.logs).toEqual(["proj-w1:p1: 5 % des Wochenlimits"]);
  env.cost.s1 = 9; await ws.tick(t += 30_000);
  env.pct = 38; await ws.tick(t += 30_000);
  expect(env.pushes.length).toBe(1);
  // Neue, höhere Schwelle in den Einstellungen: eine weitere Warnung
  env.threshold = 2; await ws.tick(t += 30_000);
  expect(env.pushes.length).toBe(2);
  // Neustart der App: Stand und gemerkte Warnungen kommen aus week-share.json
  const again = new WeekShare(d);
  expect(again.shareOf("s1")).toBe(8);
  expect(loadShare(dir).sess.find(s => s.key === "s1")!.warned).toEqual([5, 2]);
  await again.tick(t += 30_000);
  expect(env.pushes.length).toBe(2);
});

test("WeekShare: Ruhezeit holt nach, beendete Sitzungen und Aus warnen nicht", async () => {
  const { env, d } = setup();
  env.quiet = true;
  const ws = new WeekShare(d);
  let t = 1_000_000;
  await ws.tick(t);
  env.cost.s1 = 1; await ws.tick(t += 30_000);
  env.pct = 40; await ws.tick(t += 30_000);
  expect(ws.shareOf("s1")).toBe(10);
  expect(env.pushes).toEqual([]);
  env.quiet = false; await ws.tick(t += 30_000);
  expect(env.pushes.length).toBe(1);
  // Agent beendet, bevor die Schwelle erreicht war: keine Warnung mehr
  const { env: e2, d: d2 } = setup();
  e2.threshold = 10;
  const w2 = new WeekShare(d2);
  await w2.tick(t);
  e2.cost.s1 = 1; await w2.tick(t += 30_000);
  e2.agents = [];
  e2.pct = 45; await w2.tick(t += 30_000);
  expect(e2.pushes).toEqual([]);
  // Schwelle Aus
  const { env: e3, d: d3 } = setup();
  e3.threshold = 0;
  const w3 = new WeekShare(d3);
  await w3.tick(t);
  e3.cost.s1 = 1; await w3.tick(t += 30_000);
  e3.pct = 60; await w3.tick(t += 30_000);
  expect(w3.shareOf("s1")).toBe(30);
  expect(e3.pushes).toEqual([]);
});
