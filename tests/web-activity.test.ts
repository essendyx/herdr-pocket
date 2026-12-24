// Web-Oberfläche: Aktivität und Kosten. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, COSTS, fake, lastQuery, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Kosten unter Aktivität: Zeitraum, Summe mit Vergleich, Balken je Tag antippbar, Projekte, Sitzungen öffnen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="activity"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  (d.querySelector('[data-actview="costs"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?days=30");
  expect(d.querySelector(".chero b")!.textContent).toBe("121 $");
  expect(d.querySelector(".chero span")!.textContent).toContain("+21 % zum Zeitraum davor");
  expect(d.querySelectorAll(".cbar").length).toBe(30);
  // Ohne Auswahl steht der letzte Tag unter dem Diagramm
  expect(d.querySelector(".cday span")!.textContent).toBe("20,00 $");
  (d.querySelectorAll(".cbar")[28] as any).click();
  expect(d.querySelector(".cday span")!.textContent).toBe("40,00 $");
  expect(d.querySelector(".cday small")!.textContent).toBe("idlegame 30,00 $ · web 10,00 $");
  expect(d.querySelectorAll(".cbar.sel").length).toBe(1);
  // Zehn Projekte, der Rest zusammengefasst
  const rows = [...d.querySelectorAll(".crow:not(.plain) .cn")].map(x => x.textContent);
  expect(rows.length).toBe(11);
  expect(rows[10]).toBe("Weitere (2)");
  expect(d.querySelectorAll(".crow.plain").length).toBe(2);
  (d.querySelector('[data-cdays="90"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?days=90");
  expect(d.querySelector(".cbars.dense")).not.toBeNull();
  calls.length = 0;
  (d.querySelector('[data-cost-session="s7"]') as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Sitzung fortsetzen?");
  (d.querySelector("#sheetHost [data-act='1']") as any).click();
  (d.querySelector('[data-cost-session="s2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".feed")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Kosten auch in der rechten Spalte und über den Verbrauch eines Agents erreichbar", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('#sideSeg [data-sideview="costs"]') as any).click();
  await until(() => d.querySelector("#sideCosts .chero b"));
  expect((d.getElementById("sideTl") as any).hidden).toBe(true);
  expect(d.querySelector("#sideCosts .chero b")!.textContent).toBe("121 $");
  expect(d.querySelector('#sideSeg [data-sideview="costs"]')!.getAttribute("aria-pressed")).toBe("true");
  (d.querySelector('#sideSeg [data-sideview="tl"]') as any).click();
  expect((d.getElementById("sideCosts") as any).hidden).toBe(true);
  (d.querySelector('.card[data-card="w1:p2"]') as any).click();
  (await until(() => d.querySelector("[data-usage]")) as any).click();
  (await until(() => d.querySelector("#sheetHost [data-open-costs]")) as any).click();
  await until(() => d.querySelector("#p-main .chero b"));
  expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  expect(d.querySelector("#p-main .chero b")!.textContent).toBe("121 $");
  await w.happyDOM.abort(); w.close();
});

test("Aktivität: neue Arten Commit, Mitteilung, Beantwortet mit Farbe, unbekannte Art ohne Absturz, Export-Link, Englisch", async () => {
  const t = Date.now();
  fake.ACT = [
    { t, s: "commit", pane: "w1:p2", project: "idlegame", w: "Commit", d: "Login <b> fertig" },
    { t, s: "commit", pane: "w1:p2", project: "idlegame", w: "Änderung verworfen", d: "src/a.ts" },
    { t, s: "notify", pane: "w1:p2", project: "idlegame", w: "Mitteilung vom Agent", d: "Bin fertig" },
    { t, s: "answer", pane: "w1:p1", project: "smarthome", w: "Beantwortet", d: "Option 2 gewählt" },
    { t, s: "answer", pane: "w1:p1", project: "smarthome", w: "Beantwortet", d: "Abgelehnt" },
    { t, s: "irgendwas", pane: "w1:p1", project: "smarthome", w: "Neu", d: "" },
  ];
  try {
    for (const lang of ["de", "en"]) {
      fake.LANG = lang;
      const w = await boot(); const d = w.document, I = (w as any).I18N;
      (d.querySelector('.tabbar [data-tab="activity"]') as any).click();
      await tick(80);
      I.apply();
      const items = [...d.querySelectorAll("#p-main .tl-item")] as any[];
      expect(items.length).toBe(6);
      expect(items.map(x => x.querySelector(".dot").className)).toEqual(["dot done", "dot done", "dot working", "dot blocked", "dot blocked", "dot idle"]);
      const a = d.querySelector('#p-main a[href="/api/activity/export"]') as any;
      expect(a).not.toBeNull();
      expect(a.hasAttribute("download")).toBe(true);
      // Commit-Betreff bleibt Inhalt
      expect(items[0].querySelector(".what div").textContent).toBe("Login <b> fertig");
      if (lang === "en") {
        expect(a.textContent).toBe("Export");
        expect(items[1].textContent).toContain("Change discarded");
        expect(items[2].textContent).toContain("Message from the agent");
        expect(items[3].querySelector(".what div").textContent).toBe("Option 2 chosen");
        expect(items[3].textContent).toContain("Answered");
        expect(items[4].querySelector(".what div").textContent).toBe("Denied");
      } else {
        expect(a.textContent).toBe("Exportieren");
        expect(items[3].querySelector(".what div").textContent).toBe("Option 2 gewählt");
      }
      await w.happyDOM.abort(); w.close();
    }
  } finally { fake.ACT = []; fake.LANG = "de"; }
});

test("Zeitleiste: Einträge von heute mit Uhrzeit, ältere zusätzlich mit Datum", async () => {
  const today = new Date(); today.setHours(9, 5, 0, 0);
  const e = { s: "commit", pane: "w1:p2", project: "idlegame", w: "Commit", d: "x" };
  fake.ACT = [{ ...e, t: today.getTime() }, { ...e, t: new Date(2026, 10, 30, 18, 42).getTime() }];
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('.tabbar [data-tab="activity"]') as any).click();
    await until(() => d.querySelectorAll("#p-main .tl-item").length === 2);
    const [a, b] = [...d.querySelectorAll("#p-main .tl-item .when")] as any[];
    expect(a.textContent).toBe("09:05");
    expect(b.innerHTML).toMatch(/^30\.11\.<br>18:42$/);
    await w.happyDOM.abort(); w.close();
  } finally { fake.ACT = []; }
});

test("Kosten: Zusatz und MCP-Server mit Anteil, einzeln je Server; Modelle ohne Preis stehen da", async () => {
  const c = COSTS as any;
  c.extra = { every: { cost: 3.8, answer: 2.3, sends: 317 }, mcp: { fix: 26, use: 3, servers: Array.from({ length: 10 }, (_, i) => ({ name: i ? "srv" + i : "claude.ai Gmail", fix: 10 - i, use: i === 1 ? 2 : 0 })) } };
  c.unpriced = [{ model: "claude-opus-9", msgs: 12 }];
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('.tabbar [data-tab="activity"]') as any).click(); await tick(30);
    (d.querySelector('[data-actview="costs"]') as any).click();
    await until(() => d.querySelector(".xrow"));
    const rows = [...d.querySelectorAll(".xrow")].map(x => [...x.children].map(y => y.textContent));
    expect(rows[0]).toEqual(["Zusatz bei jeder Nachricht", "3,80 $3,2 %", "317 mal mitgeschickt · davon Antwortknöpfe 2,30 $"]);
    expect(rows[1]).toEqual(["MCP-Server", "29,00 $24 %", "mitgeschickt 26,00 $ · Ergebnisse 3,00 $"]);
    expect(rows[2]).toEqual(["claude.ai Gmail", "10,00 $8,3 %", "mitgeschickt 10,00 $ · Ergebnisse 0 $"]);
    expect(rows.length).toBe(11);
    expect(rows[10][0]).toBe("Weitere (2)");
    expect(d.querySelector(".costs")!.textContent).toContain("Ohne bekannten Preis und darum nicht mitgezählt: ");
    await w.happyDOM.abort(); w.close();
  } finally { delete c.extra; delete c.unpriced; }
});
