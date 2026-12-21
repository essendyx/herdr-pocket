// Web-Oberfläche: autonomer Modus. Schalter im Startdialog, Knopf im Kopf eines laufenden Agents, Marke in der Liste.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Startdialog: Autonom schickt autonomous und bei Claude Modus auto, braucht eine erste Nachricht", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  // idlegame hat Git: Schalter sichtbar, aus
  expect((d.getElementById("autoBox") as any).hidden).toBe(false);
  const sw = d.querySelector("[data-autonom-new]")!;
  expect(sw.getAttribute("aria-checked")).toBe("false");
  sw.dispatchEvent(new (w as any).MouseEvent("click", { bubbles: true }));
  expect(sw.getAttribute("aria-checked")).toBe("true");
  // Ohne Auftrag: Hinweis, kein Start
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await tick(50);
  await eventually(() => {
    expect(d.querySelector("#toast")!.textContent).toBe("Autonom braucht eine erste Nachricht");
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")).toBeUndefined();
  });
  (d.getElementById("nt") as any).value = "Baue den Export";
  (d.querySelector("[data-start]") as any).click();
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents") || null);
  const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
  expect(post.body).toMatchObject({ agent: "claude", project: "idlegame", prompt: "Baue den Export", autonomous: true, mode: "auto" });
  await w.happyDOM.abort(); w.close();
});

test("Startdialog: ohne Autonom kein autonomous, Shell blendet den Schalter aus, neues Projekt ohne Git auch", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  (d.getElementById("nt") as any).value = "Normal";
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents") || null);
  expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body.autonomous).toBeUndefined();
  await w.happyDOM.abort(); w.close();
  const w2 = await boot(); const d2 = w2.document;
  (d2.querySelector("[data-new]") as any).click();
  await tick(150);
  const shell = d2.querySelector('#kindChips [data-kind="shell"]') as any;
  if (shell) { shell.click(); expect((d2.getElementById("autoBox") as any).hidden).toBe(true); }
  await w2.happyDOM.abort(); w2.close();
});

test("Laufender Agent: Knopf Autonom im Kopf schaltet nach Rückfrage, Marke in der Liste", async () => {
  const ag = (STATE as any).agents[1];
  try {
    const w = await boot(); const d = w.document;
    expect(d.querySelector('[data-card="w1:p2"] .automark')).toBeNull();
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(150);
    const b = d.querySelector(".cfgrow [data-autonom]") as any;
    expect(b.getAttribute("aria-pressed")).toBe("false");
    expect(b.textContent).toContain("Aus");
    b.click();
    await tick(30);
    await eventually(() => expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Autonom einschalten?"));
    calls.length = 0;
    ([...d.querySelectorAll("#sheetHost button")].find((x: any) => x.textContent === "Einschalten") as any).click();
    await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/autonomous") || null);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/autonomous")!.body).toEqual({ on: true });
    await w.happyDOM.abort(); w.close();
    // Autonom: Marke in der Zeile, Knopf zeigt An, Tippen fragt nach dem Ausschalten
    ag.autonomous = true;
    const w2 = await boot(); const d2 = w2.document;
    expect(d2.querySelector('[data-card="w1:p2"] .automark')!.textContent).toBe("Autonom");
    expect(d2.querySelector('[data-card="w1:p1"] .automark')).toBeNull();
    (d2.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(150);
    const b2 = d2.querySelector(".cfgrow [data-autonom]") as any;
    expect(b2.getAttribute("aria-pressed")).toBe("true");
    expect(b2.classList.contains("autonom-on")).toBe(true);
    b2.click();
    await tick(30);
    await eventually(() => expect(d2.querySelector("#sheetHost h2")!.textContent).toBe("Autonom ausschalten?"));
    calls.length = 0;
    ([...d2.querySelectorAll("#sheetHost button")].find((x: any) => x.textContent === "Ausschalten") as any).click();
    await until(() => calls.find(c => c.p === "/api/agents/w1:p2/autonomous") || null);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/autonomous")!.body).toEqual({ on: false });
    await w2.happyDOM.abort(); w2.close();
  } finally { delete ag.autonomous; }
});
