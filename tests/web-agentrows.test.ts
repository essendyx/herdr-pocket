// Web-Oberfläche: Agent-Liste immer dreizeilig, Bausteine der Zeilen 2 und 3 (Einstellungen > Allgemein > Liste), Kasten mit dem Projekt
import { test, expect } from "bun:test";
import { boot, calls, eventually, fake, FakeWS, SLEEPER, STATE, tick, until, useWebServer } from "./helpers/web.ts";
import { ROWS_DEFAULT } from "../server/agentrows.ts";
import { PROJECT_COLORS } from "../server/projectcolors.ts";

useWebServer();
const A = { ...STATE.agents[1], status: "idle", dialog: null, title: "Speicherstand", project: "spiel", model: "claude-opus-5-5", effort: "high", mode: "auto", branch: "feat/x", ctx: 41,
  plan: [["a", "done"], ["b", "todo"]], usage: { cost: 3.19, msgs: 4 } };
const AGENTS = [
  { ...A, id: "w1:p1" },
  { ...A, id: "w1:p2", kind: "codex", model: "gpt-5.5", effort: "medium", mode: "default", branch: undefined, plan: [], usage: null, ctx: 0 },
  { ...A, id: "w1:p3", kind: "opencode", model: null, effort: null, mode: null, branch: undefined, plan: [], usage: null, ctx: 0 },
  { ...A, id: "w1:p4", kind: "agy", model: null, effort: null, mode: null, branch: "main", plan: [], usage: null, ctx: 0 },
];
// Jeder in eigenem Ordner: mehrere Agents im selben Projekt teilten sich sonst eine Karte (web-agentreiter.test.ts)
AGENTS.forEach((a: any, i) => { a.cwd = "/home/alex/src/spiel" + i; });
async function list(rows: any, extra: any = {}, desk = false) {
  fake.ROWS = rows;
  const w = await boot(w => { if (desk) w.matchMedia = (q: string) => ({ matches: q.includes("min-width: 960px"), media: q, addEventListener() {}, removeEventListener() {} }); }), d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: AGENTS, ...extra } });
  await tick();
  await eventually(() => expect(d.querySelector('#listBody [data-card="w1:p3"]')).not.toBeNull());
  const row = (id: string) => d.querySelector('#listBody [data-card="' + id + '"]')! as any;
  return { w, d, row, lines: (id: string) => [...row(id).querySelectorAll(".rline")].map((x: any) => x.textContent), end: async () => { fake.ROWS = null; await w.happyDOM.abort(); w.close(); } };
}

const DEFAULT_ROWS = { "w1:p1": ["Speicherstand", "Claude · Opus · Auto · hoch · feat/x"], "w1:p2": ["Speicherstand", "Codex · gpt-5.5 · mittel"], "w1:p3": ["Speicherstand", "OpenCode"], "w1:p4": ["Speicherstand", "Antigravity · main"] };

test("Vorgabe: drei Zeilen, die Art steht bei jedem Agent in der dritten, Fehlendes entfällt samt Trennpunkt", async () => {
  const t = await list(null);
  for (const [id, l] of Object.entries(DEFAULT_ROWS)) expect(t.lines(id)).toEqual(l);
  expect(t.row("w1:p1").querySelector(".proj + .title")).toBeNull();
  for (const id of t.row("w1:p1").querySelector(".cardhit").getAttribute("aria-labelledby").split(" ")) expect(t.d.getElementById(id)).not.toBeNull();
  await t.end();
});

test("früher ein- oder zweizeilig gespeichert oder unlesbar: erscheint dreizeilig, auch aus dem Speicher des Geräts", async () => {
  for (const rows of [{ ...ROWS_DEFAULT, lines: 1, two: ["model"] }, { ...ROWS_DEFAULT, lines: 2, two: ["model"] }, { lines: 1 }, { lines: 2, two: ["model"] }, { lines: 2, three: "x" }, "zwei"]) {
    const t = await list(rows);
    expect(t.lines("w1:p1")).toEqual(DEFAULT_ROWS["w1:p1"]);
    // Der Stand des Geräts allein (Einstellungen noch nicht da) reicht ebenso
    (t.w as any).HerdrApp.settings = {}; (t.w as any).HerdrApp.store.set("agentRows", rows); (t.w as any).HerdrApp.renderList();
    expect(t.lines("w1:p1")).toEqual(DEFAULT_ROWS["w1:p1"]);
    await t.end();
  }
});

test("schlafende Agents haben dieselben drei Zeilen und den Kasten; der offene bekommt keine weitere", async () => {
  const t = await list(null, { sleeping: [SLEEPER] }, true);
  const z = t.d.querySelector("#listBody .sleeping")!;
  expect(z.querySelectorAll(".rline").length).toBe(2);
  expect(z.querySelector(".rline .zz")).not.toBeNull();
  expect(z.querySelector(".ptile")).not.toBeNull();
  t.row("w1:p1").querySelector(".cardhit").click(); await tick(50);
  await eventually(() => expect(t.row("w1:p1").classList.contains("cur")).toBe(true));
  expect(t.lines("w1:p1")).toEqual(DEFAULT_ROWS["w1:p1"]);
  await t.end();
});

test("eigene Bausteine: Plan, Kontext und Kosten; leere Zeile entfällt überall", async () => {
  const t = await list({ three: [["plan", "ctx", "cost"], []] });
  expect(t.lines("w1:p1")).toEqual(["Plan 1/2 · Kontext 41 % · 3,19 $"]);
  // Keine Angaben: leere Zeile bleibt stehen, damit alle Einträge gleich hoch sind
  expect(t.lines("w1:p2")).toEqual([""]);
  // Steht der Titel in keiner Zeile, bleibt er in der ersten
  expect(t.row("w1:p1").querySelector(".proj + .title").textContent).toBe("Speicherstand");
  await t.end();
});

test("Einstellungen: keine Auswahl der Zeilenzahl; Bausteine wirken sofort und stehen nur in einer Zeile", async () => {
  const t = await list({ ...ROWS_DEFAULT, lines: 1 });
  (t.d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  const g: any = await until(() => t.d.getElementById("rowsGroup"));
  const btn = (s: string) => g.querySelector(s) as any;
  expect(g.querySelector("[data-row-lines]")).toBeNull();
  expect(g.textContent).not.toContain("Zeilen je Agent");
  expect(btn('[data-row-part="2:title"]').getAttribute("aria-pressed")).toBe("true");
  calls.length = 0;
  btn('[data-row-part="3:title"]').click(); await tick();
  expect(btn('[data-row-part="2:title"]').getAttribute("aria-pressed")).toBe("false");
  btn('[data-row-part="2:plan"]').click(); await tick();
  const puts = calls.filter(c => c.m === "PUT" && c.p === "/api/settings").map(c => c.body.agentRows);
  expect(puts.at(-1)).toEqual({ three: [["plan"], ["title", "kind", "model", "mode", "effort", "branch"]] });
  expect(t.lines("w1:p1")[0]).toBe("Plan 1/2");
  await t.end();
});

test("Kasten: die ersten beiden Buchstaben des Projekts, unabhängig vom Agent", async () => {
  const names = { "herdr_mobileview": "HE", "__Infrastruktur": "IN", "3d-druck": "3D", "a": "A", "übung": "ÜB", "ßx": "SS", "x-y": "XY", "...": "?" };
  const t = await list(null, { agents: [...AGENTS, ...Object.keys(names).map((project, i) => ({ ...A, id: "w9:p" + i, project, cwd: "/home/alex/src/" + project, kind: ["claude", "codex", "agy", "opencode"][i % 4] }))] });
  expect(Object.values(names)).toEqual(Object.keys(names).map((_, i) => t.row("w9:p" + i).querySelector(".ptile").textContent));
  await t.end();
});

test("Kasten: jede Farbnummer des Servers hat eine eigene, gut lesbare Farbe; ohne Nummer bleibt er grau", async () => {
  const lum = (h: string) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const t = await list(null, { agents: [...AGENTS, ...Array.from({ length: PROJECT_COLORS }, (_, i) => ({ ...A, id: "w9:p" + i, project: "projekt" + i, cwd: "/home/alex/src/projekt" + i, projectColor: i }))] });
  const style = (id: string) => t.row(id).querySelector(".ptile").getAttribute("style");
  const all = Array.from({ length: PROJECT_COLORS }, (_, i) => style("w9:p" + i));
  expect(new Set(all).size).toBe(PROJECT_COLORS);
  for (const s of all) {
    const [bg, fg] = s.match(/#[0-9a-f]{6}/g)!.map(lum);
    expect((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
  expect(style("w1:p1")).toBeNull();
  // Dieselbe Nummer ergibt nach dem Neuladen dieselbe Farbe
  await t.end();
  const u = await list(null, { agents: [...AGENTS, { ...A, id: "w9:p0", project: "projekt7", projectColor: 7 }] });
  expect(u.row("w9:p0").querySelector(".ptile").getAttribute("style")).toBe(all[7]);
  await u.end();
});

test("kein farbiger Streifen in Akzentfarbe am linken Rand", async () => {
  const css = await Bun.file(import.meta.dir + "/../web/app.css").text();
  // --c ist die Farbe der Prompt-Variablen, die erste ist dasselbe Grün
  expect(css).not.toMatch(/inset [1-9]\d*px 0 0 var\(--(accent|c)\)|border-left: [2-9]px solid var\(--(accent|c)\)/);
});
