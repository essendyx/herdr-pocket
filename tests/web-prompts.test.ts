// Prompt-Verlauf in der Oberfläche: Liste mit Tagen und Filtern, Nachladen, Neues oben, ein Prompt mit markierten Variablen
import { test, expect, beforeEach } from "bun:test";
import { boot, calls, eventually, fake, FakeWS, tick, useWebServer } from "./helpers/web.ts";
useWebServer();

const NOW = Date.now(), DAY = 86400_000;
const P = (id: number, o: any = {}) => ({ id, at: NOW - id * 1000, src: "chat", auto: false, kind: "claude", model: "claude-opus-5-6", project: "demo", title: "Anmeldung", pane: "", session: "s", preview: "Prompt " + id, len: 10, vars: 0, state: "ok", err: "", partial: false, parts: [{ k: "user", text: "Prompt " + id }], ...o });
beforeEach(() => { fake.PROMPTS = []; fake.PROMPTS_SINCE = 0; fake.PROMPTS_IMPORT = false; fake.PROMPTS_FAIL = ""; });
async function open() {
  const w: any = await boot(), d: any = w.document;
  d.querySelector('[data-tab="activity"]').click();
  await tick(20);
  d.querySelector('[data-actview="prompts"]').click();
  await eventually(() => expect(!d.querySelector(".plmore .loading")).toBe(true));
  return { w, d, rows: () => [...d.querySelectorAll(".plrow")] as any[], close: async () => { await w.happyDOM.abort(); w.close(); } };
}

test("Liste: Zeit, Herkunft, Projekt, Tage; Grenze zu übernommenen Prompts; Filter fragen neu", async () => {
  fake.PROMPTS = [P(1, { src: "optimize", vars: 2, preview: "<b>fett</b>" }), P(2, { state: "err", err: "kein Netz" }), P(3, { at: NOW - 3 * DAY, src: "old" }), P(4, { at: NOW - 3 * DAY - 5, src: "old", auto: false }), P(5, { at: NOW - 4 * DAY, src: "push", auto: true })];
  fake.PROMPTS_SINCE = NOW - DAY;
  const { d, rows, close } = await open();
  expect(rows().map(r => r.querySelector(".plsrc").textContent)).toEqual(["Optimieren", "Chat", "Aus dem Verlauf", "Aus dem Verlauf"]);
  expect(rows()[0].querySelector(".when").textContent).toMatch(/^\d\d:\d\d$/);
  expect(rows()[0].querySelector(".pltext").textContent).toBe("<b>fett</b>");
  expect(rows()[0].querySelector(".plsub").textContent).toBe("Claude · 2 Variablen · 10 Zeichen");
  expect(rows()[1].querySelector(".plerr").textContent).toBe("Fehler");
  expect(d.querySelector(".plday").textContent).toBe("Heute");
  expect(d.querySelectorAll("[data-plsince]").length).toBe(1);
  calls.length = 0;
  d.querySelector('[data-plgroup="optimize"]').click();
  await eventually(() => expect(rows()).toHaveLength(1));
  expect(calls.some(c => c.p.startsWith("/api/prompts?group=optimize"))).toBe(true);
  expect(d.querySelector('[data-plgroup="optimize"]').getAttribute("aria-pressed")).toBe("true");
  await close();
});

test("Nachladen hängt an, ohne Vorhandenes neu zu zeichnen; Neues kommt oben dazu, Laufendes wird nachgeführt", async () => {
  fake.PROMPTS = Array.from({ length: 120 }, (_, i) => P(i + 1, i ? {} : { state: "run" }));
  const { d, rows, close } = await open();
  expect(rows()).toHaveLength(50);
  const keep = rows()[10];
  for (const n of [100, 120]) { d.querySelector("[data-plolder]").click(); await eventually(() => expect(rows()).toHaveLength(n)); }
  expect(!d.querySelector("[data-plolder]")).toBe(true);
  expect(rows()[10] === keep).toBe(true);
  expect(d.querySelectorAll(".plday").length).toBe(1);
  fake.PROMPTS = [P(900, { at: NOW + 1000, preview: "Ganz neu" }), { ...fake.PROMPTS[0], state: "ok" }, ...fake.PROMPTS.slice(1)];
  FakeWS.last!.push({ type: "prompts" });
  await eventually(() => expect(rows()).toHaveLength(121));
  expect(rows()[0].querySelector(".pltext").textContent).toBe("Ganz neu");
  expect(!rows()[1].querySelector(".pill")).toBe(true);
  expect(rows()[11] === keep).toBe(true);
  expect(d.querySelectorAll(".plday").length).toBe(1);
  // Neuzeichnen der Seite (Aktivität eines Agents) lässt die Liste stehen
  FakeWS.last!.push({ type: "activity", entry: { t: NOW, s: "mcp", pane: "x", project: "p", w: "w", d: "" } });
  await tick(30);
  expect(rows()[11] === keep).toBe(true);
  await close();
});

test("Ein Prompt: ganzer Text, nur die mitgeschickten Stellen sind markiert, Kopieren ohne Namen, Springen, Aufklappen", async () => {
  const verlauf = "Zeile\n".repeat(900), text = "Nachricht: demo\nOrdner: demo\n" + verlauf + "Ende <script>";
  fake.PROMPTS = [P(1, { src: "optimize", vars: 3, len: 9999, parts: [{ k: "system", text: "Regeln für demo" }, { k: "user", text, vars: [{ n: "nachricht 2", a: 11, b: 15 }, { n: "verlauf", a: 29, b: 29 + verlauf.length }] }, { k: "every", text: "Kurz antworten" }] })];
  const { w, d, rows, close } = await open();
  let copied = ""; Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (s: string) => { copied = s; } }, configurable: true });
  rows()[0].click();
  await eventually(() => expect(!!d.querySelector(".plsheet")).toBe(true));
  const marks = () => [...d.querySelectorAll(".plsheet mark")] as any[];
  expect(marks().map(m => m.dataset.l)).toEqual(["nachricht 2", "verlauf"]);
  expect(marks()[0].textContent).toBe("demo");
  expect(marks()[0].className).not.toBe(marks()[1].className);
  expect([...d.querySelectorAll(".plpart .gsec")].map((x: any) => x.textContent)).toEqual(["Systemprompt", "Nachricht", "Zusatz bei jeder Nachricht"]);
  expect(!d.querySelector(".plsheet script")).toBe(true);
  expect([...d.querySelectorAll("[data-plvar]")].map((x: any) => x.textContent)).toEqual(["nachricht 2", "verlauf"]);
  let to: any = null; marks()[1].scrollIntoView = function () { to = this; };
  d.querySelector('[data-plvar="verlauf"]').click();
  expect(to === marks()[1]).toBe(true);
  // Lange Werte sind gekürzt, die Zahl der fehlenden Zeichen stimmt
  expect(d.querySelector("[data-plcut]").textContent).toBe("Noch " + (verlauf.length - 1500).toLocaleString("de-DE") + " Zeichen anzeigen");
  d.querySelector("[data-plcopy]").click();
  expect(copied).toBe("Regeln für demo\n\n" + text + "\n\nKurz antworten");
  d.querySelector("[data-plall]").click();
  expect(d.querySelectorAll(".pltxt")[1].textContent).toBe(text);
  expect(!d.querySelector("[data-plall]")).toBe(true);
  await close();
});

test("Alte und unvollständige Prompts sagen, was nicht mehr bekannt ist; Fehler beim Laden mit neuem Versuch", async () => {
  fake.PROMPTS = [P(1, { src: "old", partial: true, parts: [{ k: "user", text: "Sieh [Image #1]" }] }), P(2, { src: "chat", state: "lost" })];
  fake.PROMPTS_FAIL = "Geht nicht";
  const { d, rows, close } = await open();
  expect(d.querySelector(".plmore").textContent).toContain("Geht nicht");
  fake.PROMPTS_FAIL = "";
  d.querySelector("[data-plretry]").click();
  await eventually(() => expect(rows()).toHaveLength(2));
  rows()[0].click();
  await eventually(() => expect(!!d.querySelector(".plsheet")).toBe(true));
  expect(d.querySelector(".plsheet").textContent).toContain("ist nicht mehr bekannt");
  expect(d.querySelector(".plsheet").textContent).toContain("Unvollständig");
  expect(!d.querySelector(".plsheet mark")).toBe(true);
  rows()[1].click();
  await eventually(() => expect(d.querySelector(".plsheet").textContent).toContain("Ob eine Antwort kam"));
  expect(d.querySelector(".plsheet").textContent).toContain("keine Variable eingesetzt");
  await close();
});
