// Web-Oberfläche: Browser der Agents und Vorschau. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, BSTAT, calls, fake, FakeWS, openBrowserTouch, openSettings, srv, STATE, touch, until, useWebServer, withBrowser } from "./helpers/web.ts";

useWebServer();

test("Browser-Tab erscheint nur, wenn der Server ihn anbietet", async () => {
  const w = await boot();
  const d = w.document;
  const tab = () => d.querySelector('.tabbar [data-tab="browser"]') as any;
  expect(tab().hidden).toBe(true);
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  expect(tab().hidden).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Browser-Tab bettet /browser/ ein, Verlassen entfernt den Rahmen", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  const f = d.querySelector("#browserFrame iframe") as any;
  expect(f).not.toBeNull();
  expect(f.getAttribute("src")).toBe("/browser/");
  expect((d.getElementById("app") as any).dataset.tab).toBe("browser");
  expect(w.location.hash).toBe("#browser");
  // Neuer Zustand zeichnet neu, der Rahmen bleibt derselbe (Stream läuft weiter)
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector("#browserFrame iframe")).toBe(f);
  expect(d.getElementById("browserHead")!.textContent).toContain("idlegame");
  (d.querySelector('.tabbar [data-tab="agents"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector("#browserFrame iframe")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Agent im Browser: Kennzeichen auf der Karte, Tippen öffnet den Browser", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  const card = d.querySelector('[data-card="w1:p2"]')!;
  expect(card.querySelector(".bmark")).not.toBeNull();
  expect(d.querySelector('[data-card="w1:p1"] .bmark')).toBeNull();
  (card.querySelector(".bmark") as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("app") as any).dataset.tab).toBe("browser");
  // Länger als 3 Minuten her: kein Kennzeichen mehr
  FakeWS.last!.push({ type: "state", data: withBrowser(true, Date.now() - 4 * 60 * 1000) });
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector('[data-card="w1:p2"] .bmark')).toBeNull();
  expect(d.getElementById("browserHead")!.textContent).toContain("kein Agent");
  await w.happyDOM.abort(); w.close();
});

test("Browser-Schritte im Chat: eigene Zeile mit Live-Knopf", async () => {
  fake.withBrowserFeed = true;
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const bt = d.querySelector(".feed .btool")!;
  expect(bt.textContent).toContain("Öffnet");
  expect(bt.textContent).toContain("https://example.org");
  const bts = d.querySelectorAll(".feed .btool");
  expect(bts.length).toBe(2);
  expect(bts[1].textContent).toContain("Klickt");
  expect(bts[1].textContent).toContain("Anmelden");
  expect(d.querySelector(".thinking [data-open-browser]")).not.toBeNull();
  (bt.querySelector("[data-open-browser]") as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("app") as any).dataset.tab).toBe("browser");
  fake.withBrowserFeed = false;
  await w.happyDOM.abort(); w.close();
});

test("Server schaltet den Browser ab: Tab wird verlassen", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  FakeWS.last!.push({ type: "state", data: withBrowser(false) });
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("app") as any).dataset.tab).toBe("agents");
  expect(d.querySelector("#browserFrame iframe")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Desktop: Browser steht beschriftet in der Symbolleiste bei Agents und Projekten und ist dort ausgewählt", async () => {
  const w = await boot();
  const d = w.document;
  const seg = () => d.querySelector('#rail [data-tab="browser"]') as any;
  expect(seg().hidden).toBe(true);
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  expect(seg().hidden).toBe(false);
  expect(seg().querySelector(".rlname").textContent).toBe("Browser");
  seg().click();
  await new Promise(r => setTimeout(r, 20));
  expect(seg().getAttribute("aria-current")).toBe("page");
  expect((d.querySelector('#rail [data-tab="agents"]') as any).getAttribute("aria-current")).toBeNull();
  expect(d.querySelector("#browserFrame iframe")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Browser-Tab: Knopf Tastatur fokussiert das Eingabefeld von Selkies, zweiter Tipp schließt", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  const fd = (d.querySelector("#browserFrame iframe") as any).contentDocument;
  const inp = fd.createElement("input");
  inp.id = "keyboard-input-assist"; inp.setAttribute("aria-hidden", "true");
  fd.body.appendChild(inp);
  const btn = () => d.querySelector("#browserHead [data-browser-kbd]") as any;
  expect(btn().textContent).toContain("Tastatur");
  btn().click();
  expect(fd.activeElement).toBe(inp);
  expect(inp.hasAttribute("aria-hidden")).toBe(false);
  expect(btn().getAttribute("aria-pressed")).toBe("true");
  btn().click();
  expect(fd.activeElement).not.toBe(inp);
  expect(btn().getAttribute("aria-pressed")).toBe("false");
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen Browser: Status, keine MCP-Felder und kein zweiter Neustart-Knopf", async () => {
  (STATE as any).browser = true;
  const w = await openSettings();
  (STATE as any).browser = false;
  const d = w.document;
  const g = d.getElementById("browserSetGroup")!;
  expect(g.textContent).toContain("Chrome/158.0.1");
  // Den MCP-Server browser verwaltet die Liste der MCP-Server; hier nur Container, DevTools-Port, Neustart und Tabs
  expect(g.textContent).not.toContain("MCP-Server");
  expect(d.getElementById("bVer")).toBeNull();
  expect(d.getElementById("bCdp")).toBeNull();
  expect(d.querySelector("[data-bsave]")).toBeNull();
  expect(g.closest(".sblock")!.textContent).toContain("Browser");
  expect(g.closest(".sblock")!.textContent).not.toContain("Browser (MCP)");
  // Neu starten geht im Browser-Tab und beim Systemzustand, hier nicht noch einmal
  expect(g.querySelector("[data-brestart]")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: feste Desktop-Größe, Wischen verschiebt nur den Ausschnitt, nichts geht an den Browser", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  expect(f.style.width).toBe("1280px");
  expect(f.style.height).toBe("800px");
  const ov = d.querySelector("#browserFrame .btouch") as any;
  expect(ov).not.toBeNull();
  const fd = f.contentDocument; const seen: string[] = [];
  for (const t of ["mousedown", "mouseup", "click"]) fd.addEventListener(t, () => seen.push(t));
  const before = f.style.transform;
  touch(w, ov, "touchstart", [[200, 300]]);
  const mv = touch(w, ov, "touchmove", [[120, 240]]);
  touch(w, ov, "touchend", [[120, 240]]);
  expect(mv.defaultPrevented).toBe(true);
  expect(f.style.transform).not.toBe(before);
  expect(f.style.transform).toContain("translate(-80px, -60px)");
  expect(seen).toEqual([]);
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: kurzer Tipp klickt an der passenden Stelle im Browser", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  const ov = d.querySelector("#browserFrame .btouch") as any;
  const fd = f.contentDocument; const seen: any[] = [];
  for (const t of ["mousedown", "mouseup"]) fd.addEventListener(t, (e: any) => seen.push([t, e.clientX, e.clientY]));
  // erst 100/50 verschieben, dann bei (30, 40) tippen: Punkt im Browser (130, 90) bei Zoom 1
  touch(w, ov, "touchstart", [[200, 300]]); touch(w, ov, "touchmove", [[100, 250]]); touch(w, ov, "touchend", [[100, 250]]);
  const r = ov.getBoundingClientRect();
  touch(w, ov, "touchstart", [[r.left + 30, r.top + 40]]); touch(w, ov, "touchend", [[r.left + 30, r.top + 40]]);
  expect(seen).toEqual([["mousedown", 130, 90], ["mouseup", 130, 90]]);
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: zwei Finger zoomen die Ansicht, der Knopf wechselt zwischen ganzer Seite und 1:1", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  const ov = d.querySelector("#browserFrame .btouch") as any;
  touch(w, ov, "touchstart", [[100, 100], [200, 100]]);
  touch(w, ov, "touchmove", [[50, 100], [250, 100]]);
  touch(w, ov, "touchend", [[50, 100], [250, 100]]);
  expect(f.style.transform).toContain("scale(2)");
  const zb = d.querySelector("[data-browser-zoom]") as any;
  zb.click();
  expect(f.style.transform).not.toContain("scale(2)");
  expect(f.style.transform).not.toContain("scale(1)");
  zb.click();
  expect(f.style.transform).toContain("scale(1)");
  await w.happyDOM.abort(); w.close();
});

test("Browser am Handy: zwei Finger gemeinsam wischen scrollt die Seite im Browser, die Ansicht bleibt", async () => {
  const w = await openBrowserTouch();
  const d = w.document;
  const f = d.querySelector("#browserFrame iframe") as any;
  const ov = d.querySelector("#browserFrame .btouch") as any;
  const fd = f.contentDocument; const wheels: any[] = [], moves: any[] = [];
  fd.addEventListener("wheel", (e: any) => wheels.push([e.deltaX, e.deltaY, e.deltaMode]));
  fd.addEventListener("mousemove", (e: any) => moves.push([e.clientX, e.clientY]));
  const before = f.style.transform;
  // beide Finger 250 px nach oben: Seite scrollt nach unten, ganze Radschritte zu je 120 px (Selkies rät sonst die Schrittgröße)
  touch(w, ov, "touchstart", [[100, 300], [200, 300]]);
  for (let i = 1; i <= 5; i++) touch(w, ov, "touchmove", [[100, 300 - i * 50], [200, 300 - i * 50]]);
  touch(w, ov, "touchend", [[100, 50], [200, 50]]);
  expect(f.style.transform).toBe(before);
  expect(wheels).toEqual([[0, 1, 2], [0, 1, 2]]);
  // Zeiger steht vorher unter den Fingern (Mitte), damit das richtige Element scrollt
  expect(moves[0]).toEqual([150, 300]);
  await w.happyDOM.abort(); w.close();
});

test("Vorschau: Knopf an Karte und im Chat, öffnet den Dev-Server im Rahmen, Schließen löscht das Cookie", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, previews: [{ port: 5173, host: "127.0.0.1", name: "node", cwd: "/home/alex/src/idlegame" }] } });
  await new Promise(r => setTimeout(r, 20));
  const mark = d.querySelector('[data-card="w1:p2"] .pmark') as any;
  expect(mark.textContent).toBe(":5173");
  expect(mark.getAttribute("title")).toBe("Dev-Server ansehen");
  expect(d.querySelector('[data-card="w1:p1"] .pmark')).toBeNull();
  mark.click();
  expect(d.querySelector(".pview iframe")!.getAttribute("src")).toBe("/preview/5173/");
  // Antippen der Marke öffnet nicht zusätzlich den Chat
  expect(d.querySelector(".feed")).toBeNull();
  calls.length = 0;
  (d.querySelector("[data-pv-close]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(d.querySelector(".pview")).toBeNull();
  expect(calls.some(c => c.p === "/api/preview" && c.m === "DELETE")).toBe(true);
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector('.cfgrow [data-preview="5173"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Vorschau auf eigenem Host: iframe meldet sich per Einmal-Link an, Tab öffnet den Vorschau-Host", async () => {
  fake.pvPing = true;
  const w = await boot();
  const d = w.document;
  const PO = "http://localhost:" + srv.port;
  FakeWS.last!.push({ type: "state", data: { ...STATE, previewOrigin: PO, previews: [{ port: 5173, host: "127.0.0.1", name: "node", cwd: "/home/alex/src/idlegame" }] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-card="w1:p2"] .pmark') as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.find(c => c.p === "/api/preview/ticket")!.body).toEqual({ port: 5173 });
  expect(d.querySelector(".pview iframe")!.getAttribute("src")).toBe(PO + "/__herdr/auth?t=tk&to=%2Fpreview%2F5173%2F");
  expect(d.querySelector(".pview a.iconbtn")!.getAttribute("href")).toBe(PO + "/preview/5173/");
  // Neu laden holt einen frischen Link (das Ticket gilt nur einmal)
  calls.length = 0;
  (d.querySelector("[data-pv-reload]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/preview/ticket")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Vorschau auf eigenem Host ohne Access-Anmeldung dort: Hinweis und Anmelden im neuen Tab statt leerem Rahmen", async () => {
  fake.pvPing = false;
  const w = await boot();
  const d = w.document;
  const PO = "http://localhost:" + srv.port;
  const opened: any[] = [];
  (w as any).open = () => { const fake: any = { location: { href: "" }, close() {} }; opened.push(fake); return fake; };
  FakeWS.last!.push({ type: "state", data: { ...STATE, previewOrigin: PO, previews: [{ port: 5173, host: "127.0.0.1", name: "node", cwd: "/home/alex/src/idlegame" }] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-card="w1:p2"] .pmark') as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/preview/ticket")).toBe(false);
  expect(d.querySelector(".pview iframe")).toBeNull();
  const btn = d.querySelector("[data-pv-signin]") as any;
  expect(btn).not.toBeNull();
  btn.click();
  await new Promise(r => setTimeout(r, 80));
  expect(opened.length).toBe(1);
  expect(opened[0].location.href).toBe(PO + "/__herdr/auth?t=tk&to=%2Fpreview%2F5173%2F");
  // Zurück in der App: mit Anmeldung lädt der Rahmen
  fake.pvPing = true;
  w.dispatchEvent(new w.Event("focus"));
  await new Promise(r => setTimeout(r, 120));
  expect(d.querySelector(".pview iframe")!.getAttribute("src")).toContain("/__herdr/auth?t=tk");
  await w.happyDOM.abort(); w.close();
  fake.pvPing = true;
});


test("Browser-Tab: nimmt der Browser keine Live-Verbindung an, steht das da, und ein Knopf startet ihn neu", async () => {
  fake.bhealth = null; fake.bhealthAfter = null;
  const w = await boot();
  const d = w.document;
  w.HerdrApp.browserTest.wait = 5;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  const warn = () => d.getElementById("browserWarn") as any;
  const open = async () => { (d.querySelector('.tabbar [data-tab="browser"]') as any).click(); await new Promise(r => setTimeout(r, 40)); };
  // Alles in Ordnung: kein Hinweis
  await open();
  expect(calls.some(c => c.p === "/api/health/browser")).toBe(true);
  expect(warn().hidden).toBe(true);
  (d.querySelector('.tabbar [data-tab="agents"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  // Seite lädt, Live-Verbindung wird abgelehnt
  fake.bhealth = { ok: false, page: true, stream: "abgelehnt" };
  fake.bhealthAfter = { ok: true, page: true, stream: "ok" };
  await open();
  expect(warn().hidden).toBe(false);
  expect(warn().textContent).toContain("nimmt die Live-Verbindung nicht an");
  const frame = d.querySelector("#browserFrame iframe");
  calls.length = 0;
  (warn().querySelector("[data-browser-repair]") as any).click();
  await new Promise(r => setTimeout(r, 120));
  expect(calls.filter(c => c.p === "/api/settings/browser/restart").map(c => c.m)).toEqual(["POST"]);
  // Danach wieder in Ordnung: Hinweis weg, die Ansicht wurde neu verbunden
  expect(warn().hidden).toBe(true);
  expect(d.querySelector("#browserFrame iframe")).not.toBeNull();
  expect(d.querySelector("#browserFrame iframe") === frame).toBe(false);
  expect(d.getElementById("toast")!.textContent).toContain("Browser läuft wieder");
  // Verlassen räumt den Hinweis weg, auch wenn der Zustand schlecht ist
  fake.bhealth = { ok: false, page: false, stream: "unbekannt" };
  (d.querySelector("[data-browser-reload]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(warn().textContent).toContain("Der Browser antwortet nicht");
  (d.querySelector('.tabbar [data-tab="agents"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(warn().hidden).toBe(true);
  fake.bhealth = null;
  await w.happyDOM.abort(); w.close();
});

async function restartVia(d: any, label: string) {
  d.querySelector("[data-browser-restart]").click();
  const pick: any = await until(() => [...d.querySelectorAll("#ctxHost [data-cm], #sheetHost [data-act]")].find((b: any) => b.textContent.trim() === label));
  pick.click();
  await until(() => d.getElementById("sheetHost").textContent.includes(label + "?"));
  return { text: d.getElementById("sheetHost").textContent as string, ok: () => d.querySelector('#sheetHost [data-act="0"]').click(), cancel: () => d.querySelector('#sheetHost [data-act="1"]').click() };
}
const restarts = () => calls.filter(c => c.m === "POST" && c.p.startsWith("/api/settings/browser/restart")).map(c => c.p);

test("Browser-Tab: Chrome und Container auf Wunsch neu starten, erst nach Bestätigung, danach neu verbunden", async () => {
  fake.bhealth = null; fake.bhealthAfter = null;
  const w = await boot(), d = w.document as any;
  w.HerdrApp.browserTest.wait = 5;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  d.querySelector('.tabbar [data-tab="browser"]').click();
  await until(() => d.querySelector("#browserFrame iframe") && d.querySelector("[data-browser-restart]"));
  calls.length = 0;
  // Ein Agent nutzt den Browser: die Bestätigung nennt ihn, Abbrechen tut nichts
  const project = w.HerdrApp.S.agents.find((a: any) => a.id === "w1:p2").project;
  let s = await restartVia(d, "Chrome neu starten");
  expect(s.text).toContain("wird unterbrochen: " + project);
  expect(s.text).toContain("der Container läuft weiter");
  s.cancel();
  await new Promise(r => setTimeout(r, 20));
  expect(restarts()).toEqual([]);
  for (const [label, path] of [["Chrome neu starten", "/api/settings/browser/restart-chrome"], ["Container neu starten", "/api/settings/browser/restart"]]) {
    calls.length = 0;
    const frame = d.querySelector("#browserFrame iframe");
    fake.DELAY = { ["POST " + path]: 60 };
    s = await restartVia(d, label);
    s.ok();
    await until(() => d.querySelector("[data-browser-restart]").disabled);
    await until(() => !d.querySelector("[data-browser-restart]").disabled);
    expect(restarts()).toEqual([path]);
    expect(d.querySelector("[data-browser-restart]").disabled).toBe(false);
    expect(d.querySelector("#browserFrame iframe")).not.toBeNull();
    expect(d.querySelector("#browserFrame iframe") === frame).toBe(false);
    expect(d.getElementById("toast").textContent).toContain("Browser läuft wieder");
  }
  // Fehler: Meldung des Servers, der Knopf geht wieder
  fake.DELAY = undefined;
  fake.FAIL = { "POST /api/settings/browser/restart-chrome": "Chrome kam nach dem Neustart nicht zurück" };
  s = await restartVia(d, "Chrome neu starten");
  s.ok();
  await until(() => d.getElementById("toast").textContent.includes("kam nach dem Neustart nicht zurück"));
  await until(() => !d.querySelector("[data-browser-restart]").disabled);
  fake.FAIL = undefined;
  await w.happyDOM.abort(); w.close();
});

test("Browser-Tab: ohne Möglichkeit zum Neustart (Docker ohne Steuerdienst) kein Knopf", async () => {
  (BSTAT as any).canRestart = false;
  try {
    const w = await boot(), d = w.document as any;
    FakeWS.last!.push({ type: "state", data: withBrowser(true) });
    await new Promise(r => setTimeout(r, 20));
    d.querySelector('.tabbar [data-tab="browser"]').click();
    await until(() => d.querySelector("[data-browser-reload]") && !d.querySelector("[data-browser-restart]"));
    await w.happyDOM.abort(); w.close();
  } finally { delete (BSTAT as any).canRestart; }
});
