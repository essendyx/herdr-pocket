// Web-Oberfläche: Update, Docker und PR testen. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, BSTAT, calls, fake, FakeWS, FEAT, openSettings, PRODUCTION, PRS, setupReset, STATE, tick,
  useWebServer, withPr } from "./helpers/web.ts";

useWebServer();

test("Update: Punkt am Tab, Commits und Knopf, gesperrt mit Grund", async () => {
  let w = await openSettings();
  let d = w.document;
  expect(d.querySelector('.tabbar [data-tab="settings"]')!.classList.contains("upd")).toBe(true);
  const g = d.getElementById("updGroup")!;
  expect(g.textContent).toContain("Neuer Stand verfügbar");
  expect(g.textContent).toContain("Installiert: aaaaaaa");
  expect([...g.querySelectorAll(".updlist li")].map(x => x.textContent)).toEqual(["bbbbbbb Neue Funktion", "ccccccc Fehler behoben"]);
  expect(g.textContent).toContain("Tests auf GitHub bestanden");
  calls.length = 0;
  (g.querySelector("[data-upd-apply]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.some(c => c.p === "/api/update/apply" && c.m === "POST")).toBe(true);
  await w.happyDOM.abort(); w.close();
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, ci: "fail", blocker: "Die Tests auf GitHub sind für diesen Stand fehlgeschlagen" };
  try {
    w = await openSettings(); d = w.document;
    expect(d.querySelector('.tabbar [data-tab="settings"]')!.classList.contains("upd")).toBe(false);
    expect((d.querySelector("[data-upd-apply]") as any).disabled).toBe(true);
    expect(d.getElementById("updGroup")!.textContent).toContain("fehlgeschlagen");
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; }
});

test("Docker: Update zeigt das Image, Agents neu starten mit Bestätigung, Codex mit Container als Sandbox", async () => {
  const was = fake.UPD, wasF = JSON.parse(JSON.stringify(FEAT));
  fake.UPD = { ...fake.UPD, docker: "image", ctl: true };
  FEAT.features.kinds = ["claude", "codex"]; (FEAT.avail as any).codex = true; (FEAT as any).docker = "image";
  try {
    const w = await openSettings(); const d = w.document;
    const g = d.getElementById("updGroup")!;
    expect(g.textContent).toContain("Installiert: aaaaaaa (Image)");
    const b = g.querySelector("[data-agents-restart]") as any;
    expect(b).toBeTruthy();
    calls.length = 0;
    b.click(); await new Promise(r => setTimeout(r, 30));
    expect(calls.some(c => c.p === "/api/agents/restart-all")).toBe(false);
    expect(b.textContent).toContain("Wirklich");
    b.click(); await new Promise(r => setTimeout(r, 60));
    expect(calls.some(c => c.p === "/api/agents/restart-all" && c.m === "POST")).toBe(true);
    const codex = d.querySelector('[data-feat="kind:codex"]')!.closest(".row")!;
    expect(codex.textContent).toContain("Sandbox: Container");
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; Object.assign(FEAT, wasF); }
});

test("Docker: ohne Steuerdienst kein Neustart der Agents, Entwicklungsmodus ohne Update-Knopf", async () => {
  const was = fake.UPD;
  try {
    fake.UPD = { ...fake.UPD, docker: "image", ctl: false };
    let w = await openSettings(); let g = w.document.getElementById("updGroup")!;
    expect(g.querySelector("[data-agents-restart]")).toBeNull();
    expect(g.textContent).toContain("Steuerdienst läuft nicht");
    await w.happyDOM.abort(); w.close();
    fake.UPD = { ...fake.UPD, docker: "dev", ctl: true, available: false, behind: 0 };
    w = await openSettings(); g = w.document.getElementById("updGroup")!;
    expect(g.querySelector("[data-upd-apply]")).toBeNull();
    expect(g.textContent).toContain("Entwicklungsmodus");
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; }
});

test("Docker: Browser-Neustart nur mit Steuerdienst", async () => {
  const was = { ...BSTAT };
  (BSTAT as any).canRestart = false;
  (STATE as any).browser = true;
  try {
    const w = await openSettings();
    (STATE as any).browser = false;
    await new Promise(r => setTimeout(r, 100));
    expect(w.document.getElementById("browserSetGroup")!.textContent).toContain("Chrome/158.0.1");
    expect(w.document.querySelector("[data-brestart]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { delete (BSTAT as any).canRestart; Object.assign(BSTAT, was); }
});

test("Einstellungen im Docker-Betrieb: Schalter Browser lädt und startet Chrome über die App", async () => {
  const keep = JSON.parse(JSON.stringify(FEAT));
  Object.assign(FEAT, { docker: "image", browserX64: true, browserJob: null });
  FEAT.features.browser = false; FEAT.avail.browser = true;
  setupReset(false);
  fake.SETUP.browser = { docker: true, available: true, reason: null, on: false, running: false, job: null, ctl: true };
  try {
    const w = await openSettings();
    const d = w.document;
    const sw = () => d.getElementById("featGroup")!.querySelector('[data-feat="browser"]') as any;
    expect(d.getElementById("featGroup")!.textContent).toContain("rund 4,5 GB");
    expect(sw().disabled).toBe(false);
    calls.length = 0;
    sw().click();
    await tick(100);
    await eventually(() => {
      expect(calls.find(c => c.m === "POST" && c.p === "/api/browser/power")!.body).toEqual({ on: true });
      expect(calls.some(c => c.m === "PUT" && c.p === "/api/settings/features")).toBe(false);
    });
    await w.happyDOM.abort(); w.close();
  } finally {
    fake.SETUP = null;
    for (const k of Object.keys(FEAT)) delete (FEAT as any)[k];
    Object.assign(FEAT, keep);
  }
});

test("Update fehlgeschlagen: Warnhinweis in der Update-Gruppe, auf Englisch übersetzt", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, failed: "Die App startete mit sha-abc1234 nicht, zurück auf den vorigen Stand" };
  try {
    for (const lang of ["de", "en"]) {
      fake.LANG = lang;
      const w = await openSettings(); const d = w.document, I = (w as any).I18N;
      await tick(80);
      I.apply();
      const f = d.querySelector("#updGroup .updfail") as any;
      expect(f).not.toBeNull();
      expect(f.textContent).toBe(lang === "de" ? "Update fehlgeschlagenDie App startete mit sha-abc1234 nicht, zurück auf den vorigen StandAusblenden" : "Update failedThe app did not start with sha-abc1234, back to the previous versionHide");
      await w.happyDOM.abort(); w.close();
    }
    fake.UPD = was;
    const w = await openSettings(); await tick(80);
    expect(w.document.querySelector("#updGroup .updfail")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; fake.LANG = "de"; }
});

// Kanal Releases: Version und Release-Notizen statt Commits und CI; Kanal umschaltbar
test("Update: Kanal Releases zeigt Version und Notizen, Entwicklung die Commits", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", available: true, blocker: null, behind: 3, version: "v1.0.0", newer: false, ci: "ok",
    release: { tag: "v1.1.0", sha: "b".repeat(40), name: "v1.1.0", notes: "## Neu\n- **Projekte** statt Spaces", url: "https://github.com/x/y/releases/tag/v1.1.0", at: Date.parse("2026-12-04T12:00:00Z") } };
  try {
    let w = await openSettings(); let d = w.document;
    const g = d.getElementById("updGroup")!;
    expect(g.textContent).toContain("v1.1.0");
    expect(g.textContent).toContain("Projekte");
    expect([...g.querySelectorAll("strong")].map((x: any) => x.textContent)).toEqual(["Neu", "Projekte"]);
    expect(g.textContent).toContain("v1.0.0");
    expect(g.textContent).not.toContain("laufen noch");
    expect(g.querySelector(".updlist")).toBeNull();
    expect(g.querySelector('a[href="https://github.com/x/y/releases/tag/v1.1.0"]')).not.toBeNull();
    expect((g.querySelector("[data-upd-apply]") as any).disabled).toBe(false);
    expect(g.querySelector("[data-upd-channel]")).toBeNull();
    await w.happyDOM.abort(); w.close();
    // Laufender Stand ist neuer als der Release: kein Knopf, Hinweis
    fake.UPD = { ...fake.UPD, available: false, behind: 0, newer: true, version: null, blocker: "Dieser Stand ist neuer als der letzte Release (v1.1.0)" };
    w = await openSettings(); d = w.document;
    expect(d.querySelector("[data-upd-apply]")).toBeNull();
    expect(d.getElementById("updGroup")!.textContent).toContain("neuer als der letzte Release");
    await w.happyDOM.abort(); w.close();
    // Ordner folgt nicht main: Hinweis ohne Kanalbezeichnung
    fake.UPD = { ...was, channel: "dev", note: "Releases gibt es nur auf main, dieser Ordner folgt docker" };
    w = await openSettings(); d = w.document;
    expect(d.querySelector("[data-upd-channel]")).toBeNull();
    expect(d.getElementById("updGroup")!.textContent).toContain("dieser Ordner folgt docker");
    expect(d.getElementById("updGroup")!.textContent).not.toContain("Kanal");
    expect(d.querySelector(".updlist")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; }
});

test("PR testen: ohne Berechtigung kein Bereich und kein Banner, keine Kanalwahl", async () => {
  await withPr(PRODUCTION, { allowed: false }, async w => {
    const d = w.document;
    expect(d.getElementById("prWrap")!.textContent).toBe("");
    expect(d.getElementById("prBanner")!.hidden).toBe(true);
    expect(d.querySelector("[data-upd-channel]")).toBeNull();
  });
});

test("PR testen: zwei und mehr PRs, rote Tests, fremder Code und zu alter Zweig sind gesperrt oder gekennzeichnet", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("prWrap")!;
    const rows = [...g.querySelectorAll("[data-pr-row]")] as any[];
    expect(rows.length).toBe(4);
    const btn = (n: number) => g.querySelector('[data-pr-switch="' + n + '"]') as any;
    expect(btn(26).disabled).toBe(false);
    expect(btn(27).disabled).toBe(true);
    expect(rows[2].textContent).toContain("Fremder Code: läuft mit deinen Anmeldungen (Claude, GitHub, Telegram …)");
    expect(btn(28).disabled).toBe(false);
    expect(btn(29).disabled).toBe(true);
    expect(rows[3].textContent).toContain("Zu alt zum Testen, erst auf main aktualisieren");
    expect(rows[0].textContent).not.toContain("Fremder Code");
  });
});

test("PR testen: die Liste lädt beim Öffnen der Einstellungen neu und fragt nach, solange Tests laufen", async () => {
  const wu = fake.UPD, wp = fake.PRT;
  const pending = PRS.map(p => p.number === 26 ? { ...p, ci: "pending" } : p);
  fake.UPD = { ...fake.UPD, ...PRODUCTION }; fake.PRT = { allowed: true, guard: true, lock: null, state: {}, prs: pending };
  try {
    const w = await boot(w => { w.HERDR_PR_POLL = 60; });
    const d = w.document;
    await tick(80);
    calls.length = 0;
    (d.querySelector('[data-tab="settings"]') as any).click();
    // Öffnen der Einstellungen holt die Liste frisch (auf langsamen CI-Runnern dauert das länger als 40 ms)
    for (let i = 0; i < 50 && !(calls.some(c => c.p === "/api/prtest") && d.querySelector('#prWrap [data-pr-switch="26"]')); i++) await tick(20);
    expect(calls.filter(c => c.p === "/api/prtest").length).toBeGreaterThanOrEqual(1);
    const btn = () => d.querySelector('#prWrap [data-pr-switch="26"]') as any;
    expect(btn().disabled).toBe(true);
    // CI wird grün: die nächste Abfrage gibt den Knopf frei, danach fragt die Seite nicht weiter nach
    fake.PRT = { ...fake.PRT, prs: PRS };
    await tick(200);
    await eventually(() => expect(btn().disabled).toBe(false));
    const n = calls.filter(c => c.p === "/api/prtest").length;
    await tick(200);
    await eventually(() => expect(calls.filter(c => c.p === "/api/prtest").length).toBe(n));
    // Außerhalb der Einstellungen keine Abfragen
    fake.PRT = { ...fake.PRT, prs: pending };
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(40);
    (d.querySelector('.tabbar [data-tab="agents"]') as any).click();
    await tick(40);
    const m = calls.filter(c => c.p === "/api/prtest").length;
    await tick(200);
    await eventually(() => expect(calls.filter(c => c.p === "/api/prtest").length).toBe(m));
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = wu; fake.PRT = wp; }
});

test("PR testen: Tipp auf Testen fragt nach und schickt number und sha", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const d = w.document;
    calls.length = 0;
    (d.querySelector('[data-pr-switch="26"]') as any).click();
    await tick(30);
    await eventually(() => {
      expect(d.getElementById("sheetHost")!.textContent).toContain("App startet mit PR #26 neu. Deine Daten werden vorher gesichert.");
      expect(calls.some(c => c.p === "/api/prtest/switch")).toBe(false);
    });
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Testen") as any).click();
    await tick(60);
    const c = calls.find(c => c.p === "/api/prtest/switch");
    expect(c.m).toBe("POST");
    expect(c.body).toEqual({ number: 26, sha: "a".repeat(40) });
  });
});

test("PR testen: Wächter fehlt, Hinweis statt freier Knöpfe; Sperre, Hinweis statt Liste", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: false, lock: null, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("prWrap")!;
    expect(g.textContent).toContain("Der Wächter ist nicht eingerichtet. install-legacy.sh erneut ausführen.");
    expect((g.querySelector('[data-pr-switch="26"]') as any).disabled).toBe(true);
  });
  const LOCK = "Die App läuft aus einem Entwicklungsordner. install-legacy.sh erneut ausführen, dann bekommt sie einen eigenen Ordner.";
  await withPr({ ...PRODUCTION, lock: LOCK }, { allowed: true, guard: true, lock: LOCK, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("prWrap")!;
    expect(g.textContent).toContain(LOCK);
    expect(g.querySelector("[data-pr-row]")).toBeNull();
  });
});

test("PR testen: Banner im Zustand PR-Test, Tipp öffnet den Bereich, Zurück fragt nach Daten", async () => {
  const U = { state: "prtest", pr: { number: 26, title: "KI-Standardmodelle", state: "open" }, available: false, behind: 0, blocker: null };
  await withPr(U, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const d = w.document;
    const b = d.getElementById("prBanner") as any;
    expect(b.hidden).toBe(false);
    expect(b.textContent).toContain("Testversion: PR #26 KI-Standardmodelle");
    (d.querySelector('.tabbar [data-tab="agents"]') as any)?.click();
    await tick(30);
    await eventually(() => expect(d.querySelector(".set")).toBeNull());
    b.click();
    await tick(50);
    await eventually(() => {
      expect(d.querySelector("#prWrap [data-pr-leave]")).not.toBeNull();
      expect(d.getElementById("app")!.classList.contains("has-prbanner")).toBe(true);
      expect(d.querySelector(".set")).not.toBeNull();
    });
    calls.length = 0;
    (d.querySelector("[data-pr-leave]") as any).click();
    await tick(30);
    await eventually(() => expect(d.getElementById("sheetHost")!.textContent).toContain("Daten von vor dem Test zurückspielen? Änderungen aus der Testphase (neue Aufträge, Einstellungen) gehen dann verloren."));
    const labels = [...d.querySelectorAll("#sheetHost [data-act]")].map((x: any) => x.textContent);
    expect(labels).toEqual(["Zurückspielen", "Behalten", "Abbrechen"]);
    ([...d.querySelectorAll("#sheetHost [data-act]")][0] as any).click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/prtest/leave")!.body).toEqual({ restore: true }));
  });
});

test("PR testen: Banner bei unbekanntem Zustand, geschlossenem und gemergtem PR", async () => {
  await withPr({ state: "unknown", pr: null, branch: "feature/x", current: "abcdef1234", note: "Der App-Ordner steht auf feature/x, Updates gibt es nur auf main", blocker: "Noch kein Release veröffentlicht" }, { allowed: true, guard: true, lock: null, state: {}, prs: [] }, async w => {
    const d = w.document;
    expect((d.getElementById("prBanner") as any).textContent).toContain("App-Ordner nicht auf Production");
    const t = d.getElementById("updGroup")!.textContent!;
    expect(t).toContain("Der App-Ordner steht auf feature/x, Updates gibt es nur auf main");
    expect(t).not.toContain("Noch kein Release veröffentlicht");
    expect(d.querySelector("[data-pr-leave]")).not.toBeNull();
  });
  await withPr({ state: "unknown", pr: null, branch: "feature/x", current: "abcdef1234", note: "x", blocker: null }, { allowed: true, guard: true, lock: null, state: {}, prs: [] }, async w => {
    expect(w.document.getElementById("updGroup")!.textContent).toContain("The app folder is on feature/x, updates only exist on main");
  }, "en");
  for (const [st, txt] of [["closed", "PR #26 ist geschlossen"], ["merged", "PR #26 ist gemergt"]]) {
    await withPr({ state: "prtest", pr: { number: 26, title: "T", state: st }, available: false, blocker: null }, { allowed: true, guard: true, lock: null, state: {}, prs: [] }, async w => {
      expect((w.document.getElementById("prBanner") as any).textContent).toContain(txt);
    });
  }
});

test("PR testen: Update für neuen PR-Stand läuft über Jetzt aktualisieren", async () => {
  await withPr({ state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: true, behind: 3, blocker: null, release: null }, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const g = w.document.getElementById("updGroup")!;
    expect(g.textContent).toContain("Update für PR #26");
    calls.length = 0;
    (g.querySelector("[data-upd-apply]") as any).click();
    await tick(50);
    await eventually(() => expect(calls.some(c => c.p === "/api/update/apply")).toBe(true));
  });
});

test("Update fehlgeschlagen: Ausblenden schickt dismiss", async () => {
  await withPr({ ...PRODUCTION, failed: "PR #26 ließ sich nicht starten, zurück auf Production. Grund: x Code nicht zurückgesetzt, bitte von Hand." }, { allowed: false }, async w => {
    const d = w.document;
    const row = d.querySelector("#updGroup .updfail") as any;
    expect(row.textContent).toContain("Update fehlgeschlagen");
    calls.length = 0;
    (row.querySelector("[data-upd-dismiss]") as any).click();
    await tick(50);
    await eventually(() => {
      expect(calls.some(c => c.p === "/api/update/failed/dismiss" && c.m === "POST")).toBe(true);
      expect(d.querySelector("#updGroup .updfail")).toBeNull();
    });
  });
});

test("PR testen: Banner reserviert Platz (Klasse am App-Element), Zurück auch ohne Berechtigung", async () => {
  await withPr({ ...PRODUCTION }, { allowed: false }, async w => {
    expect(w.document.getElementById("app")!.classList.contains("has-prbanner")).toBe(false);
  });
  await withPr({ state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: false, blocker: null }, { allowed: false }, async w => {
    const d = w.document;
    expect(d.getElementById("app")!.classList.contains("has-prbanner")).toBe(true);
    expect(d.querySelector("#prWrap [data-pr-row]")).toBeNull();
    calls.length = 0;
    (d.querySelector("[data-pr-leave]") as any).click();
    await tick(30);
    ([...d.querySelectorAll("#sheetHost [data-act]")][1] as any).click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/prtest/leave")!.body).toEqual({ restore: false }));
  });
});

test("PR testen: nach dem ersten Laden meldet die Oberfläche einmal alive, nur im Zustand PR-Test", async () => {
  const wu = fake.UPD;
  try {
    for (const [upd, want] of [[{ boot: "b1", state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: false, blocker: null }, 1], [{ ...PRODUCTION, boot: "b1" }, 0], [{ boot: "b1", state: undefined, pr: null }, 0]] as const) {
      fake.UPD = { ...wu, ...upd };
      calls.length = 0;
      const w = await boot();
      await tick(120);
      // eine weitere Update-Nachricht (z. B. Prüfung nach 20 s) meldet nicht noch einmal
      FakeWS.last!.push({ type: "update", data: fake.UPD });
      FakeWS.last!.push({ type: "state", data: STATE });
      await tick(60);
      const alive = calls.filter(c => c.p === "/api/prtest/alive");
      expect(alive.length).toBe(want);
      if (want) { expect(alive[0].m).toBe("POST"); expect(alive[0].body).toEqual({ boot: "b1" }); }
      await w.happyDOM.abort(); w.close();
    }
  } finally { fake.UPD = wu; }
});

test("PR testen: ein schon offener Tab meldet nach dem Neustart in den PR kein alive (andere Startkennung)", async () => {
  const wu = fake.UPD;
  try {
    fake.UPD = { ...wu, ...PRODUCTION, boot: "alt" };
    calls.length = 0;
    const w = await boot();
    await tick(120);
    // Neustart: der neue Prozess meldet prtest mit neuer Startkennung, die alte Seite hört es per WebSocket
    fake.UPD = { ...wu, boot: "neu", state: "prtest", pr: { number: 26, title: "T", state: "open" }, available: false, blocker: null };
    FakeWS.last!.push({ type: "update", data: fake.UPD });
    FakeWS.last!.push({ type: "state", data: STATE });
    await tick(120);
    await eventually(() => expect(calls.filter(c => c.p === "/api/prtest/alive").length).toBe(0));
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = wu; }
});

// Alle Versionen (Changelog): alle untereinander mit Überschrift, Rückkehr zu einer älteren Version mit Bestätigung
test("Versionen: alle untereinander mit Nummer, Datum und Änderungen, ältere Version installieren mit Warnung", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, blocker: "Schon auf dem neuesten Stand", behind: 0, version: "v1.1.0" };
  fake.RELS = { version: "v1.1.0", releases: [
    { tag: "v1.2.0", sha: "", name: "v1.2.0", notes: "## Neu\n- **Kalender**", url: "https://github.com/x/y/releases/tag/v1.2.0", at: Date.parse("2026-12-05T12:00:00Z") },
    { tag: "v1.1.0", sha: "", name: "v1.1.0", notes: "- Projekte", url: "https://github.com/x/y/releases/tag/v1.1.0", at: Date.parse("2026-12-04T12:00:00Z") },
    { tag: "v1.0.0", sha: "", name: "v1.0.0", notes: "", url: "", at: Date.parse("2026-12-01T12:00:00Z") }] };
  try {
    const w = await openSettings(); const d = w.document;
    (d.querySelector("[data-rel-open]") as any).click();
    await new Promise(r => setTimeout(r, 80));
    const items = [...d.querySelectorAll(".relsheet .relitem")] as any[];
    expect(items.map(x => x.querySelector(".relhead b").textContent)).toEqual(["v1.2.0", "v1.1.0", "v1.0.0"]);
    expect(items[0].querySelector(".relhead small").textContent).toBe("05.12.2026");
    // Kein Aufklappen mehr: jede Version zeigt ihre Änderungen; die installierte ist hervorgehoben
    expect(d.querySelectorAll(".relsheet details").length).toBe(0);
    expect(items.map(x => x.classList.contains("cur"))).toEqual([false, true, false]);
    expect(items[1].getAttribute("aria-current")).toBe("true");
    expect(items[1].querySelector(".relhead").textContent).toContain("Installiert");
    expect(items[0].querySelector(".relhead").textContent).toContain("Neueste");
    expect(items[1].querySelector(".relnotes").textContent).toContain("Projekte");
    expect(items[1].querySelector("[data-rel-install]")).toBeNull();
    // Überschrift als fett, Listenpunkte als echte Liste; GitHub als schlichter Link, kein Knopf
    expect([...items[0].querySelectorAll("strong")].map((x: any) => x.textContent)).toEqual(["Neu", "Kalender"]);
    expect([...items[0].querySelectorAll(".relul li")].map((x: any) => x.textContent)).toEqual(["Kalender"]);
    expect(items[0].querySelector("a.relgh").getAttribute("href")).toBe("https://github.com/x/y/releases/tag/v1.2.0");
    expect(items[0].querySelector("a.btn")).toBeNull();
    expect(items[2].textContent).toContain("Keine Änderungen beschrieben");
    // Neuere heißt installieren, ältere zurück
    expect(items[0].querySelector("[data-rel-install]").textContent).toBe("v1.2.0 installieren");
    const back = items[2].querySelector("[data-rel-install]");
    expect(back.textContent).toBe("Zu v1.0.0 zurück");
    calls.length = 0;
    back.click(); await new Promise(r => setTimeout(r, 30));
    expect(d.querySelector("#sheetHost")!.textContent).toContain("Vorher sichert sie deine Daten");
    expect(calls.some(c => c.p === "/api/update/install")).toBe(false);
    (d.querySelector('#sheetHost [data-act="0"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p === "/api/update/install")?.body).toEqual({ tag: "v1.0.0" });
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; delete fake.RELS; }
});

test("Versionen: während eines Updates nur nachlesen, nicht installieren", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, busy: true, version: "v1.1.0" };
  fake.RELS = { version: "v1.1.0", releases: [{ tag: "v1.0.0", sha: "", name: "v1.0.0", notes: "Alt", url: "", at: 1 }] };
  try {
    const w = await openSettings(); const d = w.document;
    (d.querySelector("[data-rel-open]") as any).click();
    await new Promise(r => setTimeout(r, 80));
    expect((d.querySelector("[data-rel-install]") as any).disabled).toBe(true);
    expect(d.querySelector(".relsheet")!.textContent).toContain("nur nachlesen");
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; delete fake.RELS; }
});

test("PR testen: fremder PR nur nach deutlicher Warnung und abgetippter PR-Nummer, die mitgeschickt wird", async () => {
  await withPr(PRODUCTION, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
    const d = w.document;
    calls.length = 0;
    (d.querySelector('[data-pr-switch="28"]') as any).click();
    await tick(30);
    const host = d.getElementById("sheetHost")!;
    expect(host.textContent).toContain("Fremden PR #28 testen?");
    expect(host.textContent).toContain("Sein Code liefe mit deinen Anmeldungen");
    const inp = d.getElementById("sheetIn") as any;
    expect(inp).not.toBeNull();
    const go = () => ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Fremden Code testen") as any);
    // Leer oder falsch: Dialog bleibt, nichts geht an den Server
    go().click(); await tick(20);
    inp.value = "26"; go().click(); await tick(20);
    expect(d.getElementById("sheetInErr")!.textContent).toBe("Die PR-Nummer stimmt nicht");
    expect(calls.some(c => c.p === "/api/prtest/switch")).toBe(false);
    inp.value = " 28 "; go().click();
    await tick(60);
    const c = calls.find(c => c.p === "/api/prtest/switch");
    expect(c.body).toEqual({ number: 28, sha: "c".repeat(40), confirmForeign: 28 });
  });
});

test("PR testen: Update eines fremden PRs verlangt erneut die PR-Nummer", async () => {
  const U = { state: "prtest", pr: { number: 28, title: "Fremder Beitrag", state: "open" }, available: true, behind: 1, blocker: null };
  fake.applyForeign = 28;
  try {
    await withPr(U, { allowed: true, guard: true, lock: null, state: {}, prs: PRS }, async w => {
      const d = w.document;
      calls.length = 0;
      (d.querySelector("#updGroup [data-upd-apply]") as any).click();
      await tick(80);
      // Erster Versuch ohne Bestätigung, der Server lehnt ab, die Oberfläche fragt nach
      expect(calls.filter(c => c.p === "/api/update/apply").map(c => c.body)).toEqual([{}]);
      expect(d.getElementById("sheetHost")!.textContent).toContain("Fremden PR #28 testen?");
      (d.getElementById("sheetIn") as any).value = "28";
      ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Fremden Code testen") as any).click();
      await tick(60);
      await eventually(() => expect(calls.filter(c => c.p === "/api/update/apply").map(c => c.body)).toEqual([{}, { confirmForeign: 28 }]));
    });
  } finally { fake.applyForeign = 0; }
});

test("Versionen: Sicherung vor dem Rücksprung zurückspielen oder löschen", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, busy: false, version: "v1.2.0" };
  fake.RELS = { version: "v1.2.0", backup: { at: Date.parse("2026-12-05T10:00:00Z"), from: "v1.2.0", to: "v1.0.0", format: 0, canRestore: true },
    releases: [{ tag: "v1.2.0", sha: "", name: "v1.2.0", notes: "Neu", url: "", at: 2 }] };
  try {
    let w = await openSettings(); let d = w.document;
    (d.querySelector("[data-rel-open]") as any).click();
    await new Promise(r => setTimeout(r, 80));
    const box = d.querySelector(".relbackup")!;
    expect(box.textContent).toContain("von v1.2.0 auf v1.0.0");
    calls.length = 0;
    (box.querySelector("[data-rb-restore]") as any).click(); await new Promise(r => setTimeout(r, 30));
    expect(d.querySelector("#sheetHost")!.textContent).toContain("Änderungen seitdem gehen verloren");
    expect(calls.some(c => c.p.includes("rollback-backup"))).toBe(false);
    (d.querySelector('#sheetHost [data-act="0"]') as any).click(); await new Promise(r => setTimeout(r, 50));
    expect(calls.some(c => c.p === "/api/update/rollback-backup/restore" && c.m === "POST")).toBe(true);
    await w.happyDOM.abort(); w.close();
    // Löschen; und mit einer zu alten Version nicht zurückspielbar
    fake.RELS.backup = { ...fake.RELS.backup, canRestore: false };
    w = await openSettings(); d = w.document;
    (d.querySelector("[data-rel-open]") as any).click();
    await new Promise(r => setTimeout(r, 80));
    expect((d.querySelector("[data-rb-restore]") as any).disabled).toBe(true);
    expect(d.querySelector(".relbackup")!.textContent).toContain("erst wieder mit v1.2.0");
    calls.length = 0;
    (d.querySelector("[data-rb-drop]") as any).click(); await new Promise(r => setTimeout(r, 50));
    expect(calls.some(c => c.p === "/api/update/rollback-backup" && c.m === "DELETE")).toBe(true);
    expect(d.querySelector(".relbackup")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; delete fake.RELS; }
});

test("Update-Karte: neue Version unten mit Später, Was ist neu, Jetzt aktualisieren; einmal je Version", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: true, blocker: null, version: "v1.14.1",
    release: { tag: "v1.15.0", at: Date.now(), url: "https://github.com/x/y/releases/tag/v1.15.0", notes: "Tab CI" } };
  try {
    let w = await boot(); let d = w.document;
    await tick(60);
    const card = () => d.getElementById("updCard");
    expect(card()!.textContent).toContain("Neue Version verfügbar");
    expect(card()!.textContent).toContain("v1.15.0 ist bereit, installiert ist v1.14.1.");
    // Was ist neu: Changelog an der angebotenen Version, dort auch der Knopf zum Installieren
    fake.RELS = { version: "v1.14.1", releases: [
      { tag: "v1.15.0", sha: "", name: "v1.15.0", notes: "Tab CI", url: "", at: 2 },
      { tag: "v1.14.1", sha: "", name: "v1.14.1", notes: "Alt", url: "", at: 1 }] };
    (card()!.querySelector('[data-updc="details"]') as any).click();
    await tick(120);
    const target = d.querySelector('.relsheet [data-rel-tag="v1.15.0"]')!;
    expect(target.classList.contains("jump")).toBe(true);
    expect(target.querySelector("[data-rel-install]")!.textContent).toBe("v1.15.0 installieren");
    expect(d.querySelector('.relsheet [data-rel-tag="v1.14.1"]')!.classList.contains("cur")).toBe(true);
    delete fake.RELS;
    (d.querySelector("#sheetHost [data-close-btn]") as any)?.click();
    await tick(20);
    calls.length = 0;
    (card()!.querySelector('[data-updc="apply"]') as any).click();
    await tick(30);
    await eventually(() => expect(calls.some(c => c.p === "/api/update/apply" && c.m === "POST")).toBe(true));
    expect((card()!.querySelector('[data-updc="apply"]') as any).disabled).toBe(true);
    await w.happyDOM.abort(); w.close();
    // Später: diese Version nicht mehr zeigen, auch nach dem Neuladen nicht
    w = await boot(); d = w.document; await tick(60);
    (card()!.querySelector('[data-updc="later"]') as any).click();
    await tick(10);
    await eventually(() => {
      expect(card()?.classList.contains("show") ?? false).toBe(false);
      expect(w.localStorage.getItem("herdr-upd-skip")).toBe("v1.15.0");
    });
    FakeWS.last!.push({ type: "update", data: fake.UPD });
    await tick(20);
    await eventually(() => expect(card()?.classList.contains("show") ?? false).toBe(false));
    // Eine noch neuere Version erscheint wieder
    FakeWS.last!.push({ type: "update", data: { ...fake.UPD, release: { ...fake.UPD.release, tag: "v1.16.0" } } });
    await tick(20);
    await eventually(() => expect(card()!.textContent).toContain("v1.16.0"));
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; }
});

test("Update-Karte: anderes Gerät hat aktualisiert, diese Seite bietet Neu laden an; gesperrt oder Entwicklung ohne Karte", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, version: "v1.14.1" };
  try {
    let w = await boot(); let d = w.document; await tick(60);
    expect(d.getElementById("updCard")).toBeNull();
    FakeWS.last!.push({ type: "update", data: { ...fake.UPD, version: "v1.15.0" } });
    await tick(20);
    const c = d.getElementById("updCard")!;
    expect(c.textContent).toContain("App wurde aktualisiert");
    expect(c.querySelector('[data-updc="reload"]')).not.toBeNull();
    await w.happyDOM.abort(); w.close();
    fake.UPD = { ...fake.UPD, available: true, blocker: "Die Tests auf GitHub sind fehlgeschlagen", release: { tag: "v1.15.0", at: 0, url: "", notes: "" } };
    w = await boot(); d = w.document; await tick(60);
    expect(d.getElementById("updCard")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; }
});

const relN = (n: number, from: number) => Array.from({ length: n }, (_, i) => {
  const minor = from - i;
  return { tag: "v1." + minor + ".0", sha: "", name: "v1." + minor + ".0", notes: "- Änderung " + minor, url: "", at: Date.parse("2026-12-01T12:00:00Z") + minor * 3600_000 };
});

test("Versionen: lädt ältere seitenweise nach, ohne Doppelte, Fehler mit Erneut versuchen", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, blocker: null, behind: 0, version: "v1.20.0" };
  const p2 = relN(3, 18);
  fake.RELS_PAGES = [{ version: "v1.20.0", releases: relN(3, 21), more: true },
    // Seite 2 beginnt mit einer schon bekannten Version (neues Release zwischen den Abrufen)
    { version: "v1.20.0", releases: [relN(1, 19)[0], ...p2], more: true },
    { __fail: true }];
  fake.relPages = [];
  try {
    const w = await openSettings(); const d = w.document;
    (d.querySelector("[data-rel-open]") as any).click();
    await tick(80);
    const tags = () => [...d.querySelectorAll(".relsheet .relitem")].map((x: any) => x.dataset.relTag);
    expect(tags()).toEqual(["v1.21.0", "v1.20.0", "v1.19.0"]);
    expect(fake.relPages).toEqual([1]);
    const more = () => d.querySelector(".relsheet [data-rel-more]") as any;
    expect(more().textContent).toBe("Ältere Versionen laden");
    // Schon gezeichnete Einträge bleiben dieselben Elemente (nur angehängt, nicht neu gezeichnet)
    const first = d.querySelector(".relsheet .relitem");
    more().click(); await tick(80);
    expect(tags()).toEqual(["v1.21.0", "v1.20.0", "v1.19.0", "v1.18.0", "v1.17.0", "v1.16.0"]);
    expect(d.querySelector(".relsheet .relitem")).toBe(first);
    expect(fake.relPages).toEqual([1, 2]);
    // Ältere als die installierte heißen zurück, nur die installierte ist hervorgehoben
    expect(d.querySelector('[data-rel-install="v1.16.0"]')!.textContent).toBe("Zu v1.16.0 zurück");
    expect([...d.querySelectorAll(".relsheet .relitem.cur")].map((x: any) => x.dataset.relTag)).toEqual(["v1.20.0"]);
    // Seite 3 schlägt fehl: Hinweis und Erneut versuchen, die Liste bleibt
    more().click(); await tick(80);
    expect(d.querySelector(".relsheet .relmore")!.textContent).toContain("Erneut versuchen");
    expect(tags().length).toBe(6);
    fake.RELS_PAGES[2] = { version: "v1.20.0", releases: relN(2, 15), more: false };
    more().click(); await tick(80);
    expect(tags().slice(-2)).toEqual(["v1.15.0", "v1.14.0"]);
    // Letzte Seite: kein Knopf mehr
    expect(more()).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; delete fake.RELS_PAGES; delete fake.relPages; }
});

test("Nach dem Update: Karte Aktualisiert auf …, Was ist neu springt zur neuen Version, einmal je Version", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, blocker: null, version: "v1.15.0" };
  // Die installierte Version steht erst auf Seite 2: die Liste lädt sie für den Sprung nach
  fake.RELS_PAGES = [{ version: "v1.15.0", releases: relN(2, 17), more: true }, { version: "v1.15.0", releases: relN(2, 15), more: false }];
  fake.relPages = [];
  try {
    let w = await boot(x => x.localStorage.setItem("herdr-ver-seen", "v1.14.1")); let d = w.document;
    await tick(60);
    const card = () => d.getElementById("updCard");
    expect(card()!.textContent).toContain("Aktualisiert auf v1.15.0");
    (card()!.querySelector('[data-updc="news"]') as any).click();
    await tick(150);
    await eventually(() => expect(fake.relPages).toEqual([1, 2]));
    const cur = d.querySelector(".relsheet .relitem.cur") as any;
    expect(cur.dataset.relTag).toBe("v1.15.0");
    // Neueste oben, die installierte darunter
    expect([...d.querySelectorAll(".relsheet .relitem")].map((x: any) => x.dataset.relTag)).toEqual(["v1.17.0", "v1.16.0", "v1.15.0", "v1.14.0"]);
    expect(w.localStorage.getItem("herdr-ver-seen")).toBe("v1.15.0");
    expect(card()?.classList.contains("show") ?? false).toBe(false);
    await w.happyDOM.abort(); w.close();
    // Schon gesehen: keine Karte; erste Seite auf einem Gerät und Rücksprung merken sich still die laufende Version
    for (const seen of ["v1.15.0", null, "v1.16.0"]) {
      w = await boot(x => { if (seen) x.localStorage.setItem("herdr-ver-seen", seen); }); d = w.document;
      await tick(60);
      await eventually(() => {
        expect(d.getElementById("updCard")).toBeNull();
        expect(w.localStorage.getItem("herdr-ver-seen")).toBe("v1.15.0");
      });
      await w.happyDOM.abort(); w.close();
    }
    // Schließen (×) merkt sich die Version ebenfalls
    w = await boot(x => x.localStorage.setItem("herdr-ver-seen", "v1.14.1")); d = w.document;
    await tick(60);
    (d.getElementById("updCard")!.querySelector('[data-updc="seen"]') as any).click();
    await tick(10);
    await eventually(() => {
      expect(w.localStorage.getItem("herdr-ver-seen")).toBe("v1.15.0");
      expect(d.querySelector(".relsheet")).toBeNull();
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; delete fake.RELS_PAGES; delete fake.relPages; }
});

test("Versionen: GitHubs Standard-Notes aufgeräumt, nur Boilerplate gilt als keine Änderung", async () => {
  const was = fake.UPD;
  fake.UPD = { ...fake.UPD, channel: "release", state: "production", available: false, blocker: null, behind: 0, version: "v2.43.0" };
  fake.RELS = { version: "v2.43.0", releases: [
    { tag: "v2.43.0", sha: "", name: "v2.43.0", url: "", at: 2, notes: "## What's Changed\r\n* MCP daily_overview: Tagesübersicht by @essendyx in https://github.com/essendyx/herdr-pocket/pull/187\r\n* Abhängigkeit by @dependabot[bot] in https://github.com/essendyx/herdr-pocket/pull/186\r\n\r\n\r\n**Full Changelog**: https://github.com/essendyx/herdr-pocket/compare/v2.42.0...v2.43.0" },
    { tag: "v2.42.0", sha: "", name: "v2.42.0", url: "", at: 1, notes: "**Full Changelog**: https://github.com/essendyx/herdr-pocket/compare/v2.41.0...v2.42.0" }] };
  try {
    const w = await openSettings(); const d = w.document;
    (d.querySelector("[data-rel-open]") as any).click();
    await tick(80);
    const n = [...d.querySelectorAll(".relsheet .relnotes")].map((x: any) => x.textContent);
    expect([...d.querySelectorAll(".relsheet .relitem")[0].querySelectorAll(".relul li")].map((x: any) => x.textContent))
      .toEqual(["MCP daily_overview: Tagesübersicht (#187)", "Abhängigkeit (#186)"]);
    expect(n[0]).not.toContain("What's Changed");
    expect(n[0]).not.toContain("Full Changelog");
    expect(n[0]).not.toContain("@essendyx");
    expect(n[1]).toBe("Keine Änderungen beschrieben");
    await w.happyDOM.abort(); w.close();
  } finally { fake.UPD = was; delete fake.RELS; }
});
