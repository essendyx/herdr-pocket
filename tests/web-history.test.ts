// Web-Oberfläche: Herkunft (Marke MCP) und beendete Agents. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, fake, FakeWS, openProject, SLEEPER, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();

const wait = (ms = 60) => new Promise(r => setTimeout(r, ms));
const ENDED = [
  { key: "s:s7", sessionId: "s7", kind: "claude", project: "smarthome", title: "Alter Umbau", cwd: "/home/alex/src/smarthome", origin: "mcp", archived: true, since: Date.now() - 7200_000, endedAt: Date.now() - 3600_000, lastActive: null },
  { key: "p:w2:p1:1", sessionId: null, kind: "pi", project: "ideen", title: "ideen", cwd: "/home/alex/src/ideen", since: 1, endedAt: Date.now() - 7200_000, lastActive: null },
];

test("Über MCP gestartete Agents tragen die Marke MCP, laufend und schlafend, andere nicht", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, origin: "mcp" } : a), sleeping: [{ ...SLEEPER, origin: "mcp" }] } });
  await wait(20);
  const card = (sel: string) => d.querySelector(sel)!.closest(".card")!;
  expect(card('[data-agent="w1:p2"]').querySelector(".originmark")!.textContent).toBe("MCP");
  expect(card('.cardhit[data-agent="w1:p1"]').querySelector(".originmark")).toBeNull();
  expect(card('[data-wake="s9"]').querySelector(".originmark")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Beendete Agents: Abschnitt zugeklappt mit Anzahl, aufgeklappt geladen; Tippen fragt nach und setzt fort", async () => {
  fake.HISTORY = { rev: 3, items: ENDED };
  try {
    const w = await boot();
    const d = w.document;
    w.localStorage.removeItem("herdr:endedOpen");
    FakeWS.last!.push({ type: "state", data: { ...STATE, ended: { n: 2, rev: 3 } } });
    await wait(20);
    const tg = d.querySelector("[data-ended-toggle]") as any;
    expect(tg.textContent).toContain("2");
    expect(tg.getAttribute("aria-expanded")).toBe("false");
    expect(d.querySelector("[data-ended-open]")).toBeNull();
    calls.length = 0;
    tg.click();
    await wait();
    expect(calls.some(c => c.p === "/api/history" && c.m === "GET")).toBe(true);
    const rows = [...d.querySelectorAll("#listBody .card.ended")];
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain("Alter Umbau");
    // Über stop_agent archiviert: so beschriftet, die anderen "Beendet"
    expect(rows[0].querySelector(".zz")!.textContent).toBe("Archiviert");
    expect(rows[1].querySelector(".zz")!.textContent).toBe("Beendet");
    expect(rows[0].querySelector(".originmark")).not.toBeNull();
    expect(rows[1].querySelector(".originmark")).toBeNull();
    // Suche filtert auch die beendeten
    (d.getElementById("q") as any).value = "umbau";
    d.getElementById("q")!.dispatchEvent(new w.Event("input", { bubbles: true }));
    await wait(20);
    expect(d.querySelectorAll("#listBody .card.ended").length).toBe(1);
    (d.getElementById("q") as any).value = "";
    d.getElementById("q")!.dispatchEvent(new w.Event("input", { bubbles: true }));
    await wait(20);
    // Ohne Sitzung: nur ein Hinweis
    calls.length = 0;
    (d.querySelector('[data-ended-open="p:w2:p1:1"]') as any).click();
    await wait(20);
    expect(d.getElementById("toast")!.textContent).toContain("nicht fortsetzen");
    // Mit Sitzung: Rückfrage, dann fortsetzen im Ordner von damals
    (d.querySelector('[data-ended-open="s:s7"]') as any).click();
    const go = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Fortsetzen") as any;
    go.click();
    await wait();
    const r = calls.find(c => c.p === "/api/sessions/s7/resume");
    expect(r?.m).toBe("POST");
    expect(r?.body).toEqual({ cwd: "/home/alex/src/smarthome", kind: "claude" });
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.HISTORY; }
});

test("Beendete Agents: Entfernen nach zweitem Tippen schickt DELETE; Projektansicht zeigt nur die des Projekts", async () => {
  fake.HISTORY = { rev: 1, items: ENDED };
  try {
    const w = await boot();
    const d = w.document;
    w.localStorage.setItem("herdr:endedOpen", "true");
    FakeWS.last!.push({ type: "state", data: { ...STATE, ended: { n: 2, rev: 1 } } });
    await wait();
    calls.length = 0;
    // Das X will zweimal getippt werden: das erste macht nur scharf, keine Rückfrage
    (d.querySelector('[data-ended-forget="s:s7"]') as any).click();
    expect(d.querySelector("#sheetHost h2")).toBeNull();
    expect(d.querySelector('[data-ended-forget="s:s7"]')!.classList.contains("armed")).toBe(true);
    expect(calls.some(c => c.m === "DELETE")).toBe(false);
    (d.querySelector('[data-ended-forget="s:s7"]') as any).click();
    await wait();
    expect(calls.find(c => c.p === "/api/history/s:s7")?.m).toBe("DELETE");
    expect(d.querySelector('[data-ended-open="s:s7"]')).toBeNull();
    // Projekt smarthome: der beendete Agent dort steht unter "Beendet", der aus ideen nicht
    fake.HISTORY = { rev: 2, items: ENDED };
    FakeWS.last!.push({ type: "state", data: { ...STATE, ended: { n: 2, rev: 2 } } });
    await wait();
    await openProject(w, "/home/alex/src/smarthome");
    await wait();
    const keys = () => [...d.querySelectorAll("#p-main [data-ended-open]")].map(x => x.getAttribute("data-ended-open"));
    // Zugeklappt mit der Zahl des Projekts, Tippen klappt auf
    const tg = () => d.querySelector("#p-main [data-ended-toggle]") as any;
    expect([keys().length, tg().textContent]).toEqual([0, "Beendet1"]);
    tg().click();
    expect(keys()).toEqual(["s:s7"]);
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.HISTORY; }
});

test("Ohne beendete Agents kein Abschnitt", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, ended: { n: 0, rev: 0 } } });
  await wait(20);
  expect(d.querySelector("[data-ended-toggle]")).toBeNull();
  await w.happyDOM.abort(); w.close();
});
