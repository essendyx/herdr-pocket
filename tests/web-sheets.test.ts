// Web-Oberfläche: Fenster: modale Sheets, Lightbox, Fehler melden. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, keyDown, openSettings, srv, STATE, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

// Meldung und Idee über die Inbox: Einstellungen öffnen, Inbox einschalten, Formular füllen, Vorschau laden
async function meldungVorschau(kind: "bug" | "idea", inbox: string, felder: { title: string; text: string; kontakt?: string; diag?: boolean }) {
  const w: any = await openSettings();
  FakeWS.last!.push({ type: "state", data: { ...STATE, inboxOrigin: inbox } });
  await tick(20);
  const d = w.document;
  d.querySelector('[data-report="' + kind + '"]').click();
  d.getElementById("rpTitle").value = felder.title;
  d.getElementById("rpText").value = felder.text;
  if (felder.kontakt !== undefined) d.getElementById("rpKontakt").value = felder.kontakt;
  if (felder.diag !== undefined) d.getElementById("rpDiag").checked = felder.diag;
  calls.length = 0;
  d.querySelector("[data-report-preview]").click();
  for (let i = 0; i < 50 && !d.querySelector(".report .rp-body"); i++) await tick(10);
  return w;
}
const rpFrame = (w: any) => w.document.querySelector(".report .cr-check iframe");
const rpSend = (w: any) => w.document.querySelector("[data-report-send]");
const melde = (w: any, data: any, origin: string, source: any) => w.dispatchEvent(new w.MessageEvent("message", { data, origin, source }));

test("Fehler melden: Formular mit Kontakt, Vorschau, Prüfung der Inbox, Absenden mit Siegel und Token, nur die Nummer", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await meldungVorschau("bug", inbox, { title: "Titel", text: "Es geht etwas nicht", kontakt: "max@example.org" });
  const d = w.document;
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Titel", text: "Es geht etwas nicht", diag: true, kontakt: "max@example.org" });
  expect(d.querySelector(".report .rp-body").textContent).toBe("Text der Meldung");
  expect(d.querySelector(".report").textContent).toContain("App: abc");
  expect(d.querySelector(".report").textContent).toContain("max@example.org");
  expect(d.querySelector(".report").textContent).toContain("privates Repo");
  expect(d.querySelector(".report").textContent).toContain("Zum Senden kurz bestätigen, dass du ein Mensch bist.");
  expect(rpFrame(w).getAttribute("src")).toBe(inbox + "/pruefen");
  expect(rpFrame(w).getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
  expect(rpSend(w).textContent).toBe("Jetzt melden");
  expect(rpSend(w).disabled).toBe(true);
  // Fremde Herkunft oder fremdes Fenster zählen nicht
  melde(w, { typ: "herdr-inbox-turnstile", token: "boese" }, "http://127.0.0.1:" + srv.port, rpFrame(w).contentWindow);
  melde(w, { typ: "herdr-inbox-turnstile", token: "boese" }, inbox, w);
  expect(rpSend(w).disabled).toBe(true);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, rpFrame(w).contentWindow);
  expect(rpSend(w).disabled).toBe(false);
  melde(w, { typ: "herdr-inbox-turnstile-abgelaufen" }, inbox, rpFrame(w).contentWindow);
  expect(rpSend(w).disabled).toBe(true);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, rpFrame(w).contentWindow);
  let geoeffnet = 0; w.open = () => { geoeffnet++; return null; };
  calls.length = 0;
  rpSend(w).click();
  await tick(50);
  // Absenden schickt genau den Text der Vorschau samt Siegel und Token, nichts neu erzeugt
  expect(calls.find(c => c.p === "/api/report" && c.m === "POST")!.body).toEqual({ kind: "bug", title: "Titel", text: "Text der Meldung", diag: "App: abc", kontakt: "max@example.org", sig: "siegel", turnstile: "tok1" });
  expect(d.querySelector(".report").textContent).toContain("2026-12-08-1a2b3c");
  expect(d.querySelector(".report a[href]")).toBeNull();
  expect(rpFrame(w)).toBeNull();
  expect(geoeffnet).toBe(0);
  // Neu öffnen: frisches Formular, Kontakt nicht gemerkt
  d.querySelector("[data-close-btn]").click();
  d.querySelector('[data-report="bug"]').click();
  expect(d.getElementById("rpKontakt").value).toBe("");
  expect(d.getElementById("rpTitle").value).toBe("");
  await w.happyDOM.abort(); w.close();
});

test("Fehler melden: Prüfung abgelehnt, neues iframe, Erneut senden mit neuem Token ohne neue Vorschau", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await meldungVorschau("bug", inbox, { title: "Titel", text: "Es geht etwas nicht", diag: false });
  const d = w.document;
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Titel", text: "Es geht etwas nicht", diag: false });
  const f1 = rpFrame(w);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, f1.contentWindow);
  fake.RP_SEND = [{ gesendet: false, fehler: "Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen.", captcha: true }, { nummer: "2026-12-08-0f0f0f" }];
  calls.length = 0;
  rpSend(w).click();
  await tick(50);
  await eventually(() => expect(d.querySelector(".report .cr-status").textContent).toBe("Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen."));
  const f2 = rpFrame(w);
  expect(f2).not.toBe(f1);
  expect(rpSend(w).disabled).toBe(true);
  expect(rpSend(w).textContent).toBe("Erneut senden");
  melde(w, { typ: "herdr-inbox-turnstile", token: "alt" }, inbox, f1.contentWindow);
  expect(rpSend(w).disabled).toBe(true);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok2" }, inbox, f2.contentWindow);
  rpSend(w).click();
  await tick(50);
  await eventually(() => {
    expect(calls.filter(c => c.p === "/api/report/preview")).toHaveLength(0);
    expect(calls.filter(c => c.p === "/api/report").map(c => c.body.turnstile)).toEqual(["tok1", "tok2"]);
    expect(d.querySelector(".report").textContent).toContain("2026-12-08-0f0f0f");
  });
  fake.RP_SEND = [];
  await w.happyDOM.abort(); w.close();
});

test("Idee vorschlagen: eigener Dialog, ohne Diagnose vorausgewählt, schickt kind idea, Knopf Jetzt vorschlagen", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await meldungVorschau("idea", inbox, { title: "Dunkles Design", text: "Bitte ein dunkles Design" });
  const d = w.document;
  expect(d.querySelector(".report h2").textContent).toBe("Idee vorschlagen");
  expect(calls.find(c => c.p === "/api/report/preview")!.body).toEqual({ title: "Dunkles Design", text: "Bitte ein dunkles Design", diag: false, kind: "idea" });
  expect(rpSend(w).textContent).toBe("Jetzt vorschlagen");
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok" }, inbox, rpFrame(w).contentWindow);
  calls.length = 0;
  rpSend(w).click();
  await tick(50);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/report")!.body).toEqual({ kind: "idea", title: "Dunkles Design", text: "Text der Meldung", sig: "siegel", turnstile: "tok" });
    expect(d.querySelector(".report").textContent).toContain("2026-12-08-1a2b3c");
  });
  await w.happyDOM.abort(); w.close();
});

test("Meldung bei abgeschalteter Inbox: Vorschau ohne Prüfung und ohne Senden, Hinweis", async () => {
  fake.RP_VIA = "local";
  const w = await meldungVorschau("bug", "", { title: "Titel", text: "Es geht etwas nicht" });
  const d = w.document;
  expect(rpFrame(w)).toBeNull();
  expect(rpSend(w)).toBeNull();
  expect(d.querySelector(".report").textContent).toContain("Einreichen ist abgeschaltet");
  fake.RP_VIA = "";
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen, Rückmeldung: landet privat beim Projekt, nicht mehr öffentlich auf GitHub", async () => {
  const w: any = await openSettings();
  const t = w.document.querySelector('[data-report="bug"]').closest(".group").textContent;
  expect(t).toContain("privat beim Projekt");
  expect(t).not.toMatch(/öffentlich|GitHub/);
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
  await eventually(() => expect(d.querySelector(".lightbox")).toBeNull());
  await w.happyDOM.abort(); w.close();
});

test("Englisch: Meldung mit Prüfung, Kontakt und Hinweisen ganz übersetzt", async () => {
  fake.LANG = "en";
  try {
    const w: any = await meldungVorschau("bug", "http://localhost:" + srv.port, { title: "Titel", text: "Es geht etwas nicht", kontakt: "max@example.org" });
    const d = w.document, I = w.I18N;
    I.apply();
    const t = d.querySelector(".report").textContent;
    for (const s of ["To send, quickly confirm that you are human.", "Keys, addresses and names are redacted.", "Contact for questions", "Diagnostics", "Report now"]) expect(t).toContain(s);
    for (const s of ["Zum Senden", "geschwärzt", "Kontakt", "Jetzt melden"]) expect(t).not.toContain(s);
    d.querySelector("[data-report-edit]").click();
    I.apply();
    expect(d.querySelector('label[for="rpKontakt"]').textContent).toBe("Contact for questions (optional)");
    expect(d.querySelector("#rpKontakt").closest(".field").querySelector(".hint").textContent).toBe("Only if you want a reply. Sent along with this report and not saved in the app.");
    for (const k of ["Nicht gesendet.", "Einreichen ist abgeschaltet. Den Text kannst du von hier kopieren.", "Landet privat beim Projekt, über den Einreichungsdienst. Vor dem Senden siehst du genau, was rausgeht, Schlüssel, Adressen und Namen werden geschwärzt.", "Schlag eine neue Funktion oder Verbesserung vor. Landet ebenfalls privat beim Projekt."]) expect(I.tr(k)).not.toBe(k);
    expect(I.t("Danke! Deine Meldung ist unter der Nummer {nummer} eingegangen.", { nummer: "2026-12-08-1a2b3c" })).toBe("Thanks! Your report was received as number 2026-12-08-1a2b3c.");
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; }
});

test("Meldung: Fehler des Dienstes mit Platzhalter übersetzt, auch auf Englisch", async () => {
  const inbox = "http://localhost:" + srv.port;
  for (const lang of ["de", "en"]) {
    fake.LANG = lang;
    try {
      const w = await meldungVorschau("bug", inbox, { title: "Titel", text: "Es geht etwas nicht" });
      const d = w.document;
      melde(w, { typ: "herdr-inbox-turnstile", token: "tok" }, inbox, rpFrame(w).contentWindow);
      fake.RP_SEND = [{ gesendet: false, fehler: "Zu viele Einreichungen, bitte in {n} Minuten erneut versuchen.", werte: { n: "3" } }];
      rpSend(w).click();
      await tick(50);
      await eventually(() => {
        expect(d.querySelector(".report .cr-status").textContent).toBe(lang === "de" ? "Nicht gesendet. Zu viele Einreichungen, bitte in 3 Minuten erneut versuchen."
          : "Not sent. Too many submissions, please try again in 3 minutes.");
      });
      await w.happyDOM.abort(); w.close();
    } finally { fake.LANG = "de"; fake.RP_SEND = []; }
  }
});

test("Neuer Agent: Projektliste wird bei jedem Öffnen neu geladen, neue Ordner erscheinen ohne Neuladen der Seite", async () => {
  const w = await boot();
  const d = w.document;
  const oeffnen = async () => {
    (d.querySelector(".fab") as any).click();
    for (let i = 0; i < 400 && !d.getElementById("np"); i++) await tick(20);
  };
  const namen = () => [...d.querySelectorAll("#np option")].map((o: any) => o.value);
  await oeffnen();
  expect(namen()).not.toContain("neuesprojekt");
  keyDown(w, d.activeElement, "Escape");
  for (let i = 0; i < 100 && d.getElementById("sheetHost")!.innerHTML !== ""; i++) await tick(20);
  fake.PROJ = { root: "/home/alex/src", shown: "~/src", projects: ["idlegame", "neuesprojekt", "smarthome"], repos: ["idlegame", "smarthome"] };
  try {
    await oeffnen();
    expect(namen()).toContain("neuesprojekt");
  } finally { fake.PROJ = null; }
  await w.happyDOM.abort(); w.close();
}, 15_000);
