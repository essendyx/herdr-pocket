// Web-Oberfläche: Fenster: modale Sheets, Lightbox, Fehler melden. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, keyDown, openSettings, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Fehler melden: Formular, Vorschau mit dem gesendeten Text, dann melden", async () => {
  const w = await openSettings();
  const d = w.document;
  (d.querySelector("[data-report]") as any).click();
  (d.getElementById("rpTitle") as any).value = "Titel";
  (d.getElementById("rpText") as any).value = "Es geht etwas nicht";
  calls.length = 0;
  (d.querySelector("[data-report-preview]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Titel", text: "Es geht etwas nicht", diag: true });
  expect(d.querySelector(".rp-body")!.textContent).toContain("Diagnose");
  expect(d.querySelector("[data-report-send]")!.textContent).toBe("Jetzt melden");
  (d.querySelector("[data-report-send]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  // Absenden schickt genau den Text der Vorschau samt Siegel, nichts neu erzeugt
  expect(calls.find(c => c.p === "/api/report" && c.m === "POST")!.body).toEqual({ title: "Titel", body: "Text\n<details><summary>Diagnose</summary>", sig: "siegel" });
  expect(d.querySelector(".report")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Idee vorschlagen: eigener Dialog, ohne Diagnose vorausgewählt, schickt kind idea", async () => {
  const w = await openSettings();
  const d = w.document;
  const b = d.querySelector('[data-report="idea"]') as any;
  expect(b).not.toBeNull();
  b.click();
  expect(d.querySelector(".report h2")!.textContent).toBe("Idee vorschlagen");
  expect((d.querySelector("#rpDiag") as any).checked).toBe(false);
  (d.querySelector("#rpTitle") as any).value = "Dunkles Design";
  (d.querySelector("#rpText") as any).value = "Bitte ein dunkles Design";
  calls.length = 0;
  (d.querySelector("[data-report-preview]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Dunkles Design", text: "Bitte ein dunkles Design", diag: false, kind: "idea" });
  expect(d.querySelector("[data-report-send]")!.textContent).toBe("Jetzt vorschlagen");
  await w.happyDOM.abort(); w.close();
});
test("Sheets bleiben modal, auch nachdem die Speicherbereinigung lief (Beobachter darf nicht verschwinden)", async () => {
  const w = await boot();
  const d = w.document;
  for (let i = 0; i < 3; i++) { Bun.gc(true); await tick(10); }
  (d.querySelector(".fab") as any).click();
  for (let i = 0; i < 100 && !d.querySelector('#sheetHost [role="dialog"][aria-modal="true"]'); i++) await tick(20);
  expect(d.querySelector('#sheetHost [role="dialog"]')!.getAttribute("aria-modal")).toBe("true");
  expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Sheets: Fokus hinein, Hintergrund inert, Escape schließt und gibt den Fokus zurück", async () => {
  const w = await boot();
  const d = w.document;
  const fab = d.querySelector(".fab") as any;
  fab.focus();
  fab.click();
  // Das Sheet lädt vorher /api/projects: unter Last (ganze Suite) bis zu 8 s warten statt fester 80 ms
  for (let i = 0; i < 400 && !(d.querySelector('#sheetHost [role="dialog"]') && d.getElementById("sheetHost")!.contains(d.activeElement)); i++) await tick(20);
  const dlg = d.querySelector('#sheetHost [role="dialog"]') as any;
  // Zur Fehlersuche (wackelt nur auf CI): was steckt im Sheet-Host, wo ist der Fokus
  if (dlg?.getAttribute("aria-modal") !== "true") console.log("SHEET-DIAG", d.getElementById("sheetHost")!.innerHTML.slice(0, 300), "FOCUS", d.activeElement?.outerHTML?.slice(0, 120));
  expect(dlg.getAttribute("aria-modal")).toBe("true");
  expect(d.getElementById("sheetHost")!.contains(d.activeElement)).toBe(true);
  expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(true);
  expect(d.querySelector(".tabbar")!.hasAttribute("inert")).toBe(true);
  expect(d.getElementById("toast")!.hasAttribute("inert")).toBe(false);
  // Tab aus dem letzten Element springt zum ersten
  const f = [...dlg.querySelectorAll("button:not([disabled]), select, textarea, input")] as any[];
  f[f.length - 1].focus();
  keyDown(w, f[f.length - 1], "Tab");
  expect(dlg.contains(d.activeElement)).toBe(true);
  keyDown(w, d.activeElement, "Escape");
  for (let i = 0; i < 100 && d.getElementById("sheetHost")!.innerHTML !== ""; i++) await tick(20);
  expect(d.getElementById("sheetHost")!.innerHTML).toBe("");
  expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(false);
  expect(d.activeElement).toBe(fab);
  await w.happyDOM.abort(); w.close();
}, 15_000);

test("Lightbox hat einen echten Schließen-Knopf", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-img]") as any).click();
  const b = d.querySelector(".lightbox button.lbx") as any;
  expect(b).not.toBeNull();
  expect(b.getAttribute("aria-label")).toBe("Schließen");
  b.click();
  await tick(10);
  expect(d.querySelector(".lightbox")).toBeNull();
  await w.happyDOM.abort(); w.close();
});
