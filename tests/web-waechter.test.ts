// Web-Oberfläche: Hänger-Hinweis und Budget (waechter.js) auf der Karte, im Chat und im Budget-Sheet
import { test, expect } from "bun:test";
import { boot, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Hänger-Hinweis mit Stopp, Budget auf der Karte, Karte bei erreichtem Budget, Budget setzen", async () => {
  const w = await boot();
  const d = w.document, H = (w as any).HerdrApp;
  const base = STATE.agents[0];
  const a = { ...base, status: "working", dialog: null, stallAt: Date.now() - 17 * 60_000,
    budget: { min: 30, usd: 5, usedMin: 12, usedUsd: 3.2, hit: null } };
  H.onState({ ...STATE, agents: [a, ...STATE.agents.slice(1)] });
  const card = d.querySelector('[data-card="w1:p1"]')!;
  expect(card.querySelector(".stallmark")!.textContent).toMatch(/17/);
  expect(card.querySelector("[data-wstop]")).not.toBeNull();
  expect(card.querySelector("[data-budget]")!.textContent).toMatch(/3[.,]20/);
  // Budget erreicht: Karte im Chat mit beiden Knöpfen
  H.onState({ ...STATE, agents: [{ ...a, status: "done", stallAt: null, budget: { ...a.budget, usedMin: 30, hit: { at: Date.now(), why: "time", stopped: true } } }, ...STATE.agents.slice(1)] });
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(d.querySelector("[data-budget-more]")).not.toBeNull();
  expect(d.querySelector("[data-budget-del]")).not.toBeNull();
  // Budget setzen über das Sheet
  const puts: any[] = [];
  const orig = H.API.put;
  H.API.put = (p: string, b: any) => { puts.push({ p, b }); return Promise.resolve({}); };
  H.budgetSheet("w1:p1");
  (d.getElementById("bdMin") as any).value = "20";
  (d.querySelector("[data-budget-save]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(puts[0]).toEqual({ p: "/api/agents/w1%3Ap1/budget", b: { min: "20", usd: undefined } });
  H.API.put = orig;
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Schwelle der Budget-Warnung je Agent, Vorgabe 5 %, Wechsel speichert weekWarn", async () => {
  const w = await boot();
  const d = w.document, H = (w as any).HerdrApp;
  const host = d.createElement("div");
  host.id = "weekGroup";
  host.innerHTML = H.weekSetHTML();
  d.body.appendChild(host);
  const pressed = () => [...host.querySelectorAll("[data-week-warn]")].filter((b: any) => b.getAttribute("aria-pressed") === "true").map((b: any) => b.dataset.weekWarn);
  expect([...host.querySelectorAll("[data-week-warn]")].map((b: any) => b.dataset.weekWarn)).toEqual(["0", "2", "5", "10", "20"]);
  expect(pressed()).toEqual(["5"]);
  const puts: any[] = [];
  const orig = H.API.put;
  H.API.put = (p: string, b: any) => { puts.push({ p, b: { ...b } }); return Promise.resolve({}); };
  (host.querySelector('[data-week-warn="10"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(puts.at(-1).p).toBe("/api/settings");
  expect(puts.at(-1).b.weekWarn).toBe(10);
  expect(pressed()).toEqual(["10"]);
  H.API.put = orig;
  await w.happyDOM.abort(); w.close();
});
