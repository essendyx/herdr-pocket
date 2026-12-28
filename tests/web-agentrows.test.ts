// Web-Oberfläche: Agents in der Seitenleiste ein-, zwei- oder dreizeilig, Bausteine je Zeile (Einstellungen > Allgemein > Liste)
import { test, expect } from "bun:test";
import { boot, calls, eventually, fake, FakeWS, SLEEPER, STATE, tick, until, useWebServer } from "./helpers/web.ts";
import { ROWS_DEFAULT } from "../server/agentrows.ts";

useWebServer();
const A = { ...STATE.agents[1], status: "idle", dialog: null, title: "Speicherstand", project: "spiel", model: "claude-opus-5-5", effort: "high", mode: "auto", branch: "feat/x", ctx: 41,
  plan: [["a", "done"], ["b", "todo"]], usage: { cost: 3.19, msgs: 4 } };
const AGENTS = [
  { ...A, id: "w1:p1" },
  { ...A, id: "w1:p2", kind: "codex", model: "gpt-5.5", effort: "medium", mode: "default", branch: undefined, plan: [], usage: null, ctx: 0 },
  { ...A, id: "w1:p3", kind: "opencode", model: null, effort: null, mode: null, branch: undefined, plan: [], usage: null, ctx: 0 },
];
async function list(rows: any, extra: any = {}, desk = false) {
  fake.ROWS = rows;
  const w = await boot(w => { if (desk) w.matchMedia = (q: string) => ({ matches: q.includes("min-width: 960px"), media: q, addEventListener() {}, removeEventListener() {} }); }), d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: AGENTS, ...extra } });
  await tick();
  await eventually(() => expect(d.querySelector('#listBody [data-card="w1:p3"]')).not.toBeNull());
  const row = (id: string) => d.querySelector('#listBody [data-card="' + id + '"]')! as any;
  return { w, d, row, lines: (id: string) => [...row(id).querySelectorAll(".rline")].map((x: any) => x.textContent), end: async () => { fake.ROWS = null; await w.happyDOM.abort(); w.close(); } };
}

test("Standard: ohne Einstellung und mit 1 dieselbe Zeile wie bisher", async () => {
  const html: string[] = [];
  for (const rows of [null, { ...ROWS_DEFAULT }]) {
    const t = await list(rows);
    expect(t.lines("w1:p1")).toEqual([]);
    expect(t.row("w1:p1").className).toBe("card arow");
    expect(t.row("w1:p1").querySelector(".proj + .title").textContent).toBe("Speicherstand");
    expect(t.row("w1:p1").querySelector(".meta")).toBeNull();
    html.push(t.row("w1:p1").outerHTML);
    await t.end();
  }
  expect(html[0]).toBe(html[1]);
});

test("zwei Zeilen: Details darunter für jede Agent-Art, Fehlendes entfällt samt Trennpunkt", async () => {
  const t = await list({ ...ROWS_DEFAULT, lines: 2 });
  expect(t.row("w1:p1").querySelector(".proj + .title").textContent).toBe("Speicherstand");
  expect(t.lines("w1:p1")).toEqual(["Opus · Auto · hoch · feat/x"]);
  expect(t.lines("w1:p2")).toEqual(["Codex · gpt-5.5 · mittel"]);
  // opencode ohne weitere Angaben: die Art steht da, die Zeile bleibt
  expect(t.lines("w1:p3")).toEqual(["OpenCode"]);
  // Die Art steht nicht noch einmal als Marke in Zeile 1
  expect(t.row("w1:p2").querySelector(".cfgmini")).toBeNull();
  await t.end();
});

test("drei Zeilen: Titel in Zeile 2, Details in Zeile 3; beschriftet bleibt der Eintrag; Schlafende ebenso hoch", async () => {
  const t = await list({ ...ROWS_DEFAULT, lines: 3 }, { sleeping: [SLEEPER] });
  expect(t.lines("w1:p1")).toEqual(["Speicherstand", "Opus · Auto · hoch · feat/x"]);
  expect(t.row("w1:p1").querySelector(".proj + .title")).toBeNull();
  for (const id of t.row("w1:p1").querySelector(".cardhit").getAttribute("aria-labelledby").split(" ")) expect(t.d.getElementById(id)).not.toBeNull();
  const z = t.d.querySelector("#listBody .sleeping")!;
  expect(z.querySelectorAll(".rline").length).toBe(2);
  expect(z.querySelector(".rline .zz")).not.toBeNull();
  await t.end();
});

test("offener Agent: bei mehreren Zeilen kommt keine weitere dazu, einzeilig wie bisher", async () => {
  for (const [lines, n, meta] of [[1, 0, true], [2, 1, false], [3, 2, false]] as const) {
    const t = await list({ ...ROWS_DEFAULT, lines }, {}, true);
    t.row("w1:p1").querySelector(".cardhit").click(); await tick(50);
    await eventually(() => expect(t.row("w1:p1").classList.contains("cur")).toBe(true));
    expect(t.lines("w1:p1").length).toBe(n);
    expect(!!t.row("w1:p1").querySelector(".meta")).toBe(meta);
    await t.end();
  }
});

test("eigene Bausteine: Plan, Kontext und Kosten; leere Zeile entfällt überall", async () => {
  const t = await list({ lines: 3, two: [], three: [["plan", "ctx", "cost"], []] });
  expect(t.lines("w1:p1")).toEqual(["Plan 1/2 · Kontext 41 % · 3,19 $"]);
  // Keine Angaben: leere Zeile bleibt stehen, damit alle Einträge gleich hoch sind
  expect(t.lines("w1:p2")).toEqual([""]);
  await t.end();
});

test("Einstellungen: Zeilen und Bausteine wählen, wirkt sofort und speichert; ein Baustein steht nur in einer Zeile", async () => {
  const t = await list(null);
  (t.d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  const g: any = await until(() => t.d.getElementById("rowsGroup"));
  const btn = (s: string) => g.querySelector(s) as any;
  expect(btn('[data-row-lines="1"]').getAttribute("aria-pressed")).toBe("true");
  expect(g.querySelector("[data-row-part]")).toBeNull();
  calls.length = 0;
  btn('[data-row-lines="3"]').click(); await tick();
  expect(t.lines("w1:p1").length).toBe(2);
  expect(btn('[data-row-part="2:title"]').getAttribute("aria-pressed")).toBe("true");
  btn('[data-row-part="3:title"]').click(); await tick();
  expect(btn('[data-row-part="2:title"]').getAttribute("aria-pressed")).toBe("false");
  btn('[data-row-part="2:plan"]').click(); await tick();
  const puts = calls.filter(c => c.m === "PUT" && c.p === "/api/settings").map(c => c.body.agentRows);
  expect(puts[0]).toEqual({ ...ROWS_DEFAULT, lines: 3 });
  expect(puts.at(-1).three).toEqual([["plan"], ["title", "kind", "model", "mode", "effort", "branch"]]);
  await t.end();
});

test("drei Zeilen: Karte mit Kachel je Agent-Art, auch schlafend; bei einer und zwei Zeilen keine", async () => {
  const t = await list({ ...ROWS_DEFAULT, lines: 3 }, { sleeping: [SLEEPER] });
  const tile = (id: string) => t.row(id).querySelector(".ktile");
  expect(["w1:p1", "w1:p2", "w1:p3"].map(id => [tile(id).className, tile(id).textContent])).toEqual([["ktile kind-claude", "Cl"], ["ktile kind-codex", "Cx"], ["ktile kind-opencode", "oc"]]);
  expect(t.row("w1:p1").classList.contains("tiled")).toBe(true);
  expect(t.d.querySelector("#listBody .sleeping.tiled .ktile")).not.toBeNull();
  await t.end();
  for (const lines of [1, 2]) {
    const u = await list({ ...ROWS_DEFAULT, lines });
    expect(u.d.querySelector("#listBody .ktile, #listBody .tiled")).toBeNull();
    await u.end();
  }
});

test("kein farbiger Streifen in Akzentfarbe am linken Rand", async () => {
  const css = await Bun.file(import.meta.dir + "/../web/app.css").text();
  // --c ist die Farbe der Prompt-Variablen, die erste ist dasselbe Grün
  expect(css).not.toMatch(/inset [1-9]\d*px 0 0 var\(--(accent|c)\)|border-left: [2-9]px solid var\(--(accent|c)\)/);
});
