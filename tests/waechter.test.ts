import { test, expect } from "bun:test";
import { tmpdir } from "os";
import { join } from "path";
import { mkdtempSync } from "fs";
import { progressText, progressPrint, HangWatch, hangMinOf, quietNow, parseLimits, newBudget, advance, reached, extend, budgetView, budgetFor, usedUsd, Waechter, loadBudgets, BudgetError, type WaechterDeps } from "../server/waechter.ts";
import { DEFAULT_SETTINGS, type Settings } from "../server/store.ts";
import type { Agent } from "../server/model.ts";

const MIN = 60_000;
const agent = (o: Partial<Agent> = {}): Agent => ({ id: "w1:p1", kind: "claude", ws: "w1", tab: "t1", project: "app", cwd: "/src/app", home: "/src/app", title: "Titel", status: "working", sessionId: "s1", since: 0, ...o });

test("Fingerabdruck: laufende Uhr und Spinner zählen nicht, Token-Zähler und neue Ausgabe schon", () => {
  const a = "● Bash(npm test)\n✻ Cogitating… (5m 3s · ↓ 2.1k tokens · esc to interrupt)\n> ";
  const b = "● Bash(npm test)\n✽ Cogitating… (5m 4s · ↓ 2.1k tokens · esc to interrupt)\n> ";
  expect(progressText(a)).toBe(progressText(b));
  expect(progressText(a)).not.toBe(progressText(a.replace("2.1k", "2.3k")));
  expect(progressPrint(a, 1)).not.toBe(progressPrint(a + "\nPASS 12 tests", 1));
  // Verlauf geschrieben: anderer Abdruck, auch bei gleichem Bildschirm
  expect(progressPrint(a, 1)).not.toBe(progressPrint(a, 2));
  // Codex: "Working (12m 03s • esc to interrupt)", Uhrzeit in einer Statuszeile
  expect(progressText("• Working (12m 3s • esc to interrupt)\n 14:02:11 main")).toBe(progressText("• Working (13m 0s • esc to interrupt)\n 14:03:12 main"));
});

test("Hänger: einmal melden, erst nach einer Änderung wieder", () => {
  const h = new HangWatch();
  expect(h.see("p", true, "x", 0, 15 * MIN)).toEqual({ since: null, notify: false });
  expect(h.see("p", true, "x", 14 * MIN, 15 * MIN).notify).toBe(false);
  expect(h.see("p", true, "x", 15 * MIN, 15 * MIN)).toEqual({ since: 0, notify: true });
  expect(h.see("p", true, "x", 20 * MIN, 15 * MIN)).toEqual({ since: 0, notify: false });
  expect(h.since("p", 20 * MIN, 15 * MIN)).toBe(0);
  // Es tut sich etwas: Hinweis weg, Zähler neu
  expect(h.see("p", true, "y", 21 * MIN, 15 * MIN).since).toBeNull();
  expect(h.see("p", true, "y", 36 * MIN, 15 * MIN).notify).toBe(true);
  // Nicht mehr am Arbeiten: vergessen
  h.see("p", false, "", 37 * MIN, 15 * MIN);
  expect(h.since("p", 60 * MIN, 15 * MIN)).toBeNull();
  // Schwelle aus: nie
  expect(h.see("q", true, "x", 0, 0).notify).toBe(false);
  expect(h.see("q", true, "x", 999 * MIN, 0)).toEqual({ since: null, notify: false });
});

test("Schwelle: Standard 15 Minuten, 0 heißt aus, Unbekanntes fällt auf den Standard", () => {
  expect(hangMinOf({})).toBe(15);
  expect(hangMinOf({ hangMin: 0 })).toBe(0);
  expect(hangMinOf({ hangMin: 30 })).toBe(30);
  expect(hangMinOf({ hangMin: 7 })).toBe(15);
});

test("Ruhezeit und Stummschalten", () => {
  const s: Settings = { ...DEFAULT_SETTINGS, quiet: true };
  expect(quietNow(s, new Date(2026, 0, 1, 23), false)).toBe(true);
  expect(quietNow(s, new Date(2026, 0, 1, 14), false)).toBe(false);
  expect(quietNow(s, new Date(2026, 0, 1, 14), true)).toBe(true);
  expect(quietNow({ ...s, quiet: false }, new Date(2026, 0, 1, 23), false)).toBe(false);
});

test("Budget-Grenzen: Zeit für alle, Kosten nur für Claude", () => {
  expect(parseLimits({ min: "30" }, "codex")).toEqual({ min: 30 });
  expect(parseLimits({ usd: "2,50" }, "claude")).toEqual({ usd: 2.5 });
  expect(() => parseLimits({ usd: 5 }, "codex")).toThrow(BudgetError);
  expect(() => parseLimits({}, "claude")).toThrow(BudgetError);
  expect(() => parseLimits({ min: 0 }, "claude")).toThrow(BudgetError);
  expect(() => parseLimits({ min: 1.5 }, "claude")).toThrow(BudgetError);
  expect(() => parseLimits({ usd: "abc" }, "claude")).toThrow(BudgetError);
});

test("Budget zählt nur Arbeitszeit und Kosten seit dem Setzen, auch über /clear", () => {
  const a = agent();
  const b = newBudget(a, { min: 10, usd: 5 }, 1.2, 0);
  advance(b, { ...a, status: "blocked" }, 1.2, 60_000, 60_000);
  expect(b.workedMs).toBe(0);
  advance(b, a, 3.2, 60_000, 120_000);
  expect(b.workedMs).toBe(60_000);
  expect(usedUsd(b)).toBeCloseTo(2, 5);
  expect(reached(b)).toBeNull();
  // /clear: neue Sitzung in derselben Pane, Kosten der alten bleiben angerechnet
  const c = { ...a, sessionId: "s2" };
  expect(budgetFor([b], c)).toBe(b);
  advance(b, c, 3.5, 0, 130_000);
  expect(usedUsd(b)).toBeCloseTo(5.5, 5);
  expect(b.key).toBe("s2");
  expect(reached(b)).toBe("cost");
  // Weitermachen: gleiches Budget obendrauf, über den Verbrauch hinaus
  extend(b);
  expect(b.hit).toBeUndefined();
  expect(b.usd!).toBeGreaterThan(usedUsd(b));
  expect(reached(b)).toBeNull();
  // Andere Pane im gleichen Ordner, andere Sitzung: nicht dasselbe Budget
  expect(budgetFor([b], agent({ id: "w1:p9", sessionId: "x" }))).toBeUndefined();
  // Kosten zeigt die Ansicht nur bei Claude
  const cx = newBudget(agent({ kind: "codex" }), { min: 5 }, 0, 0);
  expect(budgetView(cx)!.usedUsd).toBeNull();
});

function setup(o: { status?: Agent["status"]; dialog?: boolean; settings?: Partial<Settings> & { hangMin?: number }; kind?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "waechter-"));
  let a = agent({ status: o.status || "working", kind: o.kind || "claude" });
  const keys: string[][] = [], prompts: string[] = [], pushes: any[] = [];
  let cost = 0, screen = "✻ Working… (1m 2s · ↓ 100 tokens)";
  const d: WaechterDeps = {
    agents: () => [a], screen: async () => screen, logMtime: () => 1, cost: async () => cost,
    dialogOpen: async () => !!o.dialog, keys: async (_id, k) => { keys.push(k); if (a.kind !== "opencode") a = { ...a, status: "done" }; },
    prompt: async (_id, t) => { prompts.push(t); }, notify: async p => { pushes.push(p); },
    settings: () => ({ ...DEFAULT_SETTINGS, quiet: false, lang: "de", ...o.settings }), muted: () => false, lang: () => "de",
    changed: () => {}, sleep: async () => {}, dir,
  };
  const w = new Waechter(d);
  return { w, dir, keys, prompts, pushes, get a() { return a; }, set a(v) { a = v; }, setCost: (c: number) => { cost = c; }, setScreen: (s: string) => { screen = s; } };
}

test("Wächter: hängender Agent meldet sich einmal, mit Name und Minuten", async () => {
  const t = setup();
  await t.w.tick(1_000);
  await t.w.tick(1_000 + 15 * MIN);
  await t.w.tick(1_000 + 16 * MIN);
  expect(t.pushes).toHaveLength(1);
  expect(t.pushes[0].title).toBe("app scheint zu hängen");
  expect(t.pushes[0].body).toBe("Seit 15 Min keine Ausgabe");
  expect(t.w.stallAt(t.a.id, 1_000 + 16 * MIN)).toBe(1_000);
  // Token-Zähler zählt hoch: kein Hänger mehr
  t.setScreen("✻ Working… (17m 2s · ↓ 900 tokens)");
  await t.w.tick(1_000 + 17 * MIN);
  expect(t.w.stallAt(t.a.id, 1_000 + 17 * MIN)).toBeNull();
});

test("Wächter: Schwelle aus und Ruhezeit schicken nichts", async () => {
  const t = setup({ settings: { hangMin: 0 } });
  await t.w.tick(1_000); await t.w.tick(1_000 + 60 * MIN);
  expect(t.pushes).toHaveLength(0);
});

test("Budget erreicht: arbeitender Agent wird wie mit dem Stopp-Knopf unterbrochen und gemeldet", async () => {
  const t = setup();
  t.w.set(t.a, { min: 1 }, 0, 0);
  await t.w.tick(1_000);
  await t.w.tick(1_000 + 61_000);
  expect(t.keys).toEqual([["esc"]]);
  expect(t.pushes.map(p => p.title)).toContain("app: Budget erreicht");
  expect(t.pushes.find(p => p.title.includes("Budget")).body).toBe("Budget von 1 Min erreicht, angehalten");
  const v = t.w.view(t.a)!;
  expect(v.hit!.why).toBe("time");
  expect(v.hit!.stopped).toBe(true);
  // Gespeichert, überlebt einen Neustart
  expect(loadBudgets(t.dir)[0].hit!.why).toBe("time");
  // Nur einmal
  await t.w.tick(1_000 + 122_000);
  expect(t.keys).toHaveLength(1);
  // Weitermachen: Budget obendrauf, Agent wird angestoßen
  await t.w.resume(t.a);
  expect(t.prompts).toEqual(["Mach bitte da weiter, wo du aufgehört hast."]);
  expect(t.w.view(t.a)!.hit).toBeNull();
  expect(t.w.view(t.a)!.min).toBe(2);
});

test("Budget erreicht, während eine Freigabe offen ist: nie unterbrechen, nur melden", async () => {
  const t = setup({ dialog: true });
  t.w.set(t.a, { usd: 1 }, 0, 0);
  t.setCost(1.5);
  await t.w.tick(1_000);
  expect(t.keys).toHaveLength(0);
  expect(t.w.view(t.a)!.hit!.stopped).toBe(false);
  expect(t.pushes[0].body).toBe("Budget von 1,00 $ erreicht, wartet gerade auf dich");
  const b = setup({ status: "blocked" });
  b.w.set(b.a, { usd: 1 }, 0, 0);
  b.setCost(2);
  await b.w.tick(1_000);
  expect(b.keys).toHaveLength(0);
});

test("opencode will Esc zweimal", async () => {
  const t = setup({ kind: "opencode" });
  t.w.set(t.a, { min: 1 }, 0, 0);
  await t.w.tick(1_000); await t.w.tick(1_000 + 61_000);
  expect(t.keys).toEqual([["esc"], ["esc"]]);
});

test("Budget entfernen", () => {
  const t = setup();
  t.w.set(t.a, { min: 5 }, 0, 0);
  expect(t.w.remove(t.a)).toBe(true);
  expect(t.w.view(t.a)).toBeNull();
  expect(loadBudgets(t.dir)).toEqual([]);
});
