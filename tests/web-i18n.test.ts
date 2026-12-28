// Web-Oberfläche: Sprache: Englisch, Deutsch, Zahlen- und Zeitformat. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import { join } from "path";
import { boot, calls, fake, openProject, SEC, STATE, tick, until, useWebServer, WEB, withWt } from "./helpers/web.ts";

useWebServer();

test("Englisch ist Standard: Oberfläche übersetzt, Chat-Inhalte bleiben, Umschalter auf Deutsch", async () => {
  fake.LANG = "en";
  try {
    const w = await boot();
    const d = w.document;
    await new Promise(r => setTimeout(r, 150));
    // happy-dom meldet DOM-Änderungen nicht immer an den MutationObserver; im Browser geprüft. Darum einmal selbst anstoßen.
    (w as any).I18N.apply();
    expect(d.documentElement.lang).toBe("en");
    expect(d.body.textContent).toContain("waiting");
    expect((w as any).I18N.tr("vor 10 Min")).toBe("10 min ago");
    expect((w as any).I18N.tr("Wartet auf dich")).toBe("Waiting for you");
    expect((w as any).I18N.tr("Ergebnisse aus raus")).not.toContain("off");
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await until(() => d.querySelector(".msg-user"));
    // Eigene Nachricht "Hallo" bleibt deutsch, auch wenn sie ein bekanntes Wort wäre
    expect([...d.querySelectorAll(".msg-user")].some((e: any) => e.textContent.includes("Hallo"))).toBe(true);
    (d.querySelector('[data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 200));
    (w as any).I18N.apply();
    const set = d.getElementById("p-main")!.textContent!;
    expect(set).toContain("Language");
    expect(set).toContain("App language");
    expect(set).not.toContain("Einstellungen");
    expect(d.querySelector('[data-lang="en"]')!.getAttribute("aria-pressed")).toBe("true");
    let reloaded = false;
    (w as any).location.reload = () => { reloaded = true; };
    calls.length = 0;
    (d.querySelector('[data-lang="de"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(w.localStorage.getItem("herdr-lang")).toBe("de");
    expect(reloaded).toBe(true);
    // Gilt für alle Geräte: der Server bekommt die Sprache, sonst nichts
    expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body).toEqual({ lang: "de" });
  } finally { fake.LANG = "de"; }
});

test("Zeitformat 12h/24h: für alle Geräte umschaltbar, Uhrzeiten folgen der Wahl", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 200));
  expect(d.querySelector('[data-clock=""]')!.getAttribute("aria-pressed")).toBe("true");
  let reloaded = 0;
  (w as any).location.reload = () => { reloaded++; };
  calls.length = 0;
  (d.querySelector('[data-clock="12"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  // Erst beim Server gespeichert, dann neu geladen
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body.clock).toBe("12");
  expect(w.localStorage.getItem("herdr-clock")).toBe("12");
  (d.querySelector('[data-clock=""]') as any).click();   // schon aktiv (kein echter Reload im Test): nichts passiert
  expect(reloaded).toBe(1);
  // Die Gebietsschema-Erweiterung erzwingt die Stundenzählung, unabhängig von der Sprache
  const at = new Date(2026, 0, 1, 15, 5);
  expect(at.toLocaleTimeString("de-DE-u-hc-h12", { hour: "2-digit", minute: "2-digit" })).toMatch(/03:05|3:05/);
  expect(at.toLocaleTimeString("en-US-u-hc-h23", { hour: "2-digit", minute: "2-digit" })).toBe("15:05");
  w.localStorage.setItem("herdr-clock", "24");
  (w as any).eval(await Bun.file(join(WEB, "i18n.js")).text());
  expect((w as any).I18N.dtlocale()).toBe("de-DE-u-hc-h23");
  expect((w as any).I18N.locale()).toBe("de-DE");
  w.localStorage.removeItem("herdr-clock");
});

test.skipIf(!process.env.I18N_SCAN)("Sammeln: deutsche Reste in der englischen Oberfläche", async () => {
  fake.LANG = "en";
  const found = new Set<string>();
  const SKIP = ".msg-text,.msg-user,.term,.screenfeed,.codeblock,.dwrap,.tablewrap,.prt,.rp-body,.secret,.title,.space-h,.nm,pre,code,textarea,input,script,style,[data-noi18n]";
  const scan = (d: any) => {
    const rec = (n: any) => { if (n.nodeType === 3) { const t = n.data.trim(); if (t && !(n.parentElement && n.parentElement.closest(SKIP))) found.add(t); } for (let c = n.firstChild; c; c = c.nextSibling) rec(c); };
    rec(d.body);
    d.querySelectorAll("[title],[placeholder],[aria-label]").forEach((e: any) => { for (const a of ["title", "placeholder", "aria-label"]) { const v = e.getAttribute(a); if (v && !e.closest(".msg-text,.msg-user")) found.add(v); } });
  };
  const wait = (ms = 200) => new Promise(r => setTimeout(r, ms));
  try {
    for (const view of ["agent", "settings", "jobs", "activity", "projects"]) {
      SEC.local = true;
      const w = await boot(); const d = w.document; await wait();
      if (view === "agent") (d.querySelector('[data-agent="w1:p1"]') as any).click();
      else (d.querySelector('[data-tab="' + view + '"]') as any)?.click();
      await wait(400); scan(d);
      if (view === "agent") { (d.querySelector('[data-view="changes"]') as any)?.click(); await wait(); scan(d); }
      if (view === "jobs") { (d.querySelector("[data-job-new]") as any)?.click(); await wait(); scan(d); }
    }
  } finally { fake.LANG = "de"; SEC.local = false; }
  await Bun.write(process.env.I18N_SCAN!, JSON.stringify([...found], null, 0));
});

test("Englisch: Inhalte bleiben unberührt, App-Texte darin werden übersetzt, Zahlen nach Sprache", async () => {
  fake.LANG = "en";
  try {
    const w = await boot();
    const d = w.document, I = (w as any).I18N;
    const box = d.createElement("div");
    box.innerHTML = '<div class="msg-text">Speichern und Abbrechen</div>' +
      '<div class="codewrap"><pre class="codeblock"><code>Kopieren</code></pre><div class="cbtns" data-i18n><button title="Kopieren">Kopieren</button></div></div>' +
      '<div class="jprompt" data-noi18n>Bitte Speichern drücken</div><div class="hint">Speichern</div>';
    d.body.appendChild(box);
    I.apply(box);
    expect(box.querySelector(".msg-text")!.textContent).toBe("Speichern und Abbrechen");
    expect(box.querySelector("code")!.textContent).toBe("Kopieren");
    expect(box.querySelector(".cbtns button")!.textContent).toBe("Copy");
    expect(box.querySelector(".cbtns button")!.getAttribute("title")).toBe("Copy");
    expect(box.querySelector(".jprompt")!.textContent).toBe("Bitte Speichern drücken");
    expect(box.querySelector(".hint")!.textContent).toBe("Save");
    expect(I.t("Frage {n} von {m}", { n: 2, m: 3 })).toBe("Question 2 of 3");
    expect(I.pl(1, "{n} Datei", "{n} Dateien")).toBe("1 file");
    expect(I.t("{n} Tokens", { n: 12345 })).toBe("12,345 tokens");
    expect((w as any).HerdrUI.usd(1.5)).toBe("$1.50");
    // Keine Schlüssel mehr, die JS-Quelltext sind
    expect(Object.keys((w as any).I18N_EN).filter(k => k.includes("' + ")).length).toBe(0);
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; }
});

test("lang-en.js nur bei Englisch: Seiten nennen es im template, i18n.js schreibt es mit Version dahinter", async () => {
  const { versionAssets, localAssets } = await import("../server/assets.ts");
  for (const page of ["index.html", "login.html"]) {
    const html = await Bun.file(join(WEB, page)).text();
    // Kein direktes Skript mehr, nur das template (das der Server mit versioniert)
    expect(html.match(/lang-en\.js/g)!.length).toBe(1);
    expect(html).toContain('<template id="lang-en"><script src="/lang-en.js"></script></template>');
    expect(localAssets(html)).toContain("/lang-en.js");
    // i18n.js ohne defer, sonst ginge document.write ins Leere
    expect(html).toMatch(/<script src="\/i18n\.js"><\/script>/);
  }
  const src = await Bun.file(join(WEB, "i18n.js")).text();
  const run = (lang: string | null) => {
    const w = new Window({ url: "http://127.0.0.1/", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
    w.document.write(versionAssets('<html><body><template id="lang-en"><script src="/lang-en.js"></script></template></body></html>', { "/lang-en.js": "abc1" }));
    if (lang) w.localStorage.setItem("herdr-lang", lang);
    const written: string[] = [];
    Object.defineProperty(w.document, "readyState", { value: "loading", configurable: true });
    (w.document as any).write = (h: string) => { written.push(h); };
    (w as any).eval(src);
    w.close();
    return written;
  };
  expect(run("de")).toEqual([]);
  expect(run(null)).toEqual(['<script src="/lang-en.js?v=abc1"></script>']);
  expect(run("en")).toEqual(['<script src="/lang-en.js?v=abc1"></script>']);
});

test("Deutsch: Zahlen und Kosten mit Komma", async () => {
  const w = await boot();
  const I = (w as any).I18N;
  expect(I.t("{n} Tokens", { n: 12345 })).toBe("12.345 Tokens");
  expect((w as any).HerdrUI.usd(1.5)).toBe("1,50 $");
  expect(I.pl(3, "{n} Datei", "{n} Dateien")).toBe("3 Dateien");
  await w.happyDOM.abort(); w.close();
});

test("Englisch: Vertrauens-Karte in Liste und Chat mit übersetzten Knöpfen, Ordner bleibt", async () => {
  const a = STATE.agents[0] as any, old = a.dialog, os = a.status;
  a.dialog = { hash: "trust000000000000", kind: "trust", title: "", question: "Diesem Ordner vertrauen?", detail: "/home/alex/src/neu", options: ["No, exit", "Yes, I trust this folder"], descs: ["", ""], freeText: null, cursor: 1 };
  a.status = "blocked";
  fake.LANG = "en";
  try {
    const w = await boot();
    const d = w.document, I = (w as any).I18N;
    await tick(80);
    I.apply();
    const lb = d.querySelector('.card[data-card="w1:p1"] .ask button') as any;
    expect(lb.textContent).toBe("Trust this folder?");
    expect(d.querySelector('.card[data-card="w1:p1"] .ask code')!.textContent).toBe("/home/alex/src/neu");
    lb.click();
    await tick(120);
    I.apply();
    const card = d.querySelector(".feed .perm.trust") as any;
    expect(card.querySelector(".q")!.textContent).toContain("Trust this folder?");
    expect([...card.querySelectorAll("button[data-opt]")].map((b: any) => b.textContent)).toEqual(["Yes, trust", "No, end it"]);
    expect(card.querySelector("code")!.textContent).toBe("/home/alex/src/neu");
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; a.status = os; fake.LANG = "de"; }
});

test("Englisch: Grund „ignorierte Dateien nicht gesichert“ beim übrigen Worktree übersetzt", async () => {
  fake.LANG = "en";
  try {
    const worktrees = [{ name: "smarthome-ign", main: "/home/alex/src/smarthome", branch: "agent/ign", blocked: "2 ignorierte Dateien nicht gesichert" },
      { name: "smarthome-ein", main: "/home/alex/src/smarthome", branch: "agent/ein", blocked: "1 ignorierte Datei nicht gesichert" }];
    await withWt(async () => {
      const w = await boot(); const d = w.document;
      await openProject(w, "/home/alex/src/smarthome");
      const rows = [...d.querySelectorAll(".wtleft .wtwhy")].map((x: any) => x.textContent);
      expect(rows).toEqual(["2 ignored files not saved", "1 ignored file not saved"]);
      await w.happyDOM.abort(); w.close();
    }, { worktrees });
  } finally { fake.LANG = "de"; }
});

test("Englisch: neue Oberflächen (Worktree, Vorlagen, Systemzustand, Push-Details) ganz übersetzt", async () => {
  fake.LANG = "en";
  try {
    const w = await boot(); const d = w.document, I = (w as any).I18N;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    I.apply();
    expect(d.getElementById("wtL")!.textContent).toBe("Own worktree");
    expect(d.querySelector("#wtBox .na-l small")!.textContent).toBe("Own folder and branch, fresh from the current main");
    expect(d.querySelector("#wtNameBox .hint")!.textContent).toBe("Folder <project>-<branch>. An existing branch is checked out.");
    expect(d.querySelector("#naMore .na-st")!.textContent).toBe("Model and options");
    expect(d.querySelector(".pk-q")!.getAttribute("placeholder")).toBe("Search projects");
    expect(d.querySelector('label[for="wtAgent"]')!.textContent).toBe("Together with agent");
    expect((d.getElementById("wtAgent") as any).options[0].textContent).toBe("None");
    expect(I.t("{n} Commits nicht gepusht", { n: 2 })).toBe("2 commits not pushed");
    for (const k of ["Alle aufräumen", "Agent darin starten", "Trotzdem löschen", "Worktree gelöscht", "Prüfung fehlgeschlagen", "Der gewählte Agent läuft nicht mehr"]) expect(I.tr(k)).not.toBe(k);
    (d.querySelector("[data-close-btn]") as any).click();
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(200);
    I.apply();
    const g = d.getElementById("doctorGroup")!;
    expect(g.querySelector("[data-doctor-run]")!.textContent).toBe("Check again");
    expect(d.querySelector('[data-sw="detail"]')!.closest(".row")!.textContent).toContain("With AI summary");
    expect(I.tr("Den Ordner idlegame-x gibt es schon")).toBe("The folder idlegame-x already exists");
    expect(I.tr("Datei ist nicht geändert: a/b.ts")).toBe("File is not changed: a/b.ts");
    // Fehlermeldungen des Servers, auch zusammengesetzte
    expect(I.tr("Der Code sieht nicht richtig aus")).toBe("The code does not look right");
    expect(I.tr("Keine der gewählten Dateien ist geändert")).toBe("None of the selected files is changed");
    expect(I.tr("Dieser Agent ist nicht eingerichtet")).toBe("This agent is not set up");
    expect(I.tr("git status ging nicht: fatal: x")).toBe("git status failed: fatal: x");
    expect(I.tr("Der Branch ist 3 Commits hinter origin/main. Erst den Agent zusammenführen lassen.")).toBe("The branch is 3 commits behind origin/main. Have the agent merge first.");
    expect(I.tr("Wird noch von Aufträgen genutzt: Backup")).toBe("Still used by jobs: Backup");
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; }
});

test("Englisch: Dateiarten in der Git-Ansicht und „(Vorgabe)“ im Modell-Menü übersetzt", async () => {
  fake.LANG = "en";
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(60);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(80);
    (w as any).I18N.apply();
    const kinds = [...d.querySelectorAll("[data-gfile] .gk")].map(x => x.textContent);
    expect(kinds.length).toBeGreaterThan(0);
    for (const k of kinds) expect(["neu", "geändert", "gelöscht", "umbenannt", "konflikt", "unverfolgt"]).not.toContain(k);
    const opts = [...d.querySelectorAll("option")].map(o => o.textContent || "");
    expect(opts.some(o => o.includes("(Vorgabe)"))).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; }
});

test("Englisch: Platzhalter der Auftragsaufgabe nennt den gewählten Agent, auch Codex", async () => {
  fake.LANG = "en";
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-tab="jobs"]') as any).click();
    await tick(80);
    (d.querySelector("[data-job-new]") as any).click();
    await tick(80);
    (d.querySelector('[data-jengine="codex"]') as any).click();
    await tick(80);
    (w as any).I18N.apply();
    const ph = d.getElementById("jPrompt")!.getAttribute("placeholder")!;
    expect(ph.startsWith("What should Codex do?")).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; }
});


test("Anzeige-Einstellungen vom Server (data-pref-* an <html>) gehen vor dem Speicher des Geräts", async () => {
  const w = await boot();
  const root = w.document.documentElement;
  w.localStorage.setItem("herdr-clock", "12");
  w.localStorage.setItem("herdr-datefmt", "mdy/");
  root.setAttribute("data-pref-lang", "de");
  root.setAttribute("data-pref-clock", "24");
  root.setAttribute("data-pref-datefmt", "");
  root.setAttribute("data-pref-theme", "dark");
  (w as any).eval(await Bun.file(join(WEB, "theme.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "i18n.js")).text());
  expect((w as any).I18N.clock).toBe("24");
  expect((w as any).I18N.datefmt).toBe("");
  expect((w as any).I18N.lang).toBe("de");
  expect((w as any).THEME.value).toBe("dark");
  expect(root.dataset.theme).toBe("dark");
  // Der Zwischenspeicher folgt dem Server (für den Fall, dass der einmal nichts mitschickt)
  expect(w.localStorage.getItem("herdr-clock")).toBe("24");
  expect(w.localStorage.getItem("herdr-datefmt")).toBeNull();
  expect(w.localStorage.getItem("herdr-theme")).toBe("dark");
  for (const a of ["lang", "clock", "datefmt", "theme"]) root.removeAttribute("data-pref-" + a);
  w.localStorage.removeItem("herdr-clock"); w.localStorage.removeItem("herdr-theme");
});

test("Server ohne Anzeige-Einstellungen: das erste Gerät überträgt seine bisherigen Werte", async () => {
  fake.PREFS_UNSYNCED = true;
  calls.length = 0;
  try {
    const w = await boot(x => { x.localStorage.setItem("herdr-clock", "24"); x.localStorage.setItem("herdr-datefmt", "ymd-"); });
    // boot wertet i18n.js vor pre aus: einmal neu, wie beim echten Laden mit diesen Werten
    (w as any).eval(await Bun.file(join(WEB, "i18n.js")).text());
    calls.length = 0;
    delete (w as any).HerdrApp.settings.clock;   // der Start hat sie im Test schon übertragen
    (w as any).HerdrApp.savePrefs({});
    await new Promise(r => setTimeout(r, 100));
    expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body).toEqual({ lang: "de", clock: "24", datefmt: "ymd-", theme: "auto" });
    w.localStorage.removeItem("herdr-clock"); w.localStorage.removeItem("herdr-datefmt");
  } finally { fake.PREFS_UNSYNCED = false; }
});

test("Server mit Anzeige-Einstellungen: beim Start wird nichts übertragen", async () => {
  calls.length = 0;
  await boot();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.some(c => c.p === "/api/settings" && c.m === "PUT")).toBe(false);
});

// Wörter, die im Englischen nicht vorkommen. Umlaute und ß melden sich von selbst.
const GERMAN = /[äöüÄÖÜß]|(?<!\p{L})(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer|und|oder|nicht|kein|keine|mit|ohne|ist|sind|wird|werden|für|von|vom|zum|zur|auf|aus|bei|beim|nach|noch|nur|schon|wenn|dann|hier|jetzt|gerade|wieder|alle|alles|leer|raus|rein|aktuell|zuletzt|fertig|erst|sich|du|dein|deine|deinen|dich|dir|ging|geht|gibt|läuft|laden|lade|starten|starte|senden|speichern|löschen|öffnen|Datei|Dateien|Schlüssel|Einstellungen|Nachricht|Nachrichten|Freigabe|Sitzung|Sitzungen|Befehl|Ordner|Uhr|Heute|Gestern|Tage|Tagen|Woche)(?!\p{L})/iu;
// Testdaten und Inhalte des Nutzers, die in den Ansichten stehen (aus helpers/web.ts)
const DATA = ["herdr läuft und antwortet", "Noch 8 GB frei", "Bald aufräumen, Chrome", "codex ist nicht installiert", "Einrichtungsassistent öffnen <b>"];

test("Englisch: Hauptansichten und alle Einstellungsbereiche ohne deutsche Reste", async () => {
  fake.LANG = "en";
  SEC.local = true;
  const found = new Set<string>();
  const CONTENT = ".msg-text,.msg-user,.term,.screenfeed,.codeblock,.dwrap,.tablewrap,.prt,.rp-body,.secret,.title,.space-h,.nm,pre,code,textarea,script,style,template,[data-noscan]";
  const ownData = (s: string) => DATA.some(x => s.includes(x));
  const scan = (w: any, view: string) => {
    const d = w.document;
    w.I18N.apply();
    const rec = (n: any) => {
      if (n.nodeType === 1 && n.matches(CONTENT)) return;
      if (n.nodeType === 3) { const t = n.data.trim(); if (GERMAN.test(t) && !ownData(t)) found.add(view + ": " + t); }
      for (let c = n.firstChild; c; c = c.nextSibling) rec(c);
    };
    rec(d.body);
    d.querySelectorAll("[title],[placeholder],[aria-label]").forEach((e: any) => {
      if (e.closest(".msg-text,.msg-user")) return;
      for (const a of ["title", "placeholder", "aria-label"]) { const v = e.getAttribute(a); if (v && GERMAN.test(v) && !ownData(v)) found.add(view + " " + a + ": " + v); }
    });
  };
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  try {
    await tick(150); scan(w, "Liste");
    for (const tab of ["jobs", "activity", "projects", "backlog", "prwatch"]) { H.setTab(tab); await tick(150); scan(w, tab); }
    for (const p of ["smarthome", "ideen"]) { H.setTab("projects"); (d.querySelector('[data-project$="/' + p + '"]') as any).click(); await tick(150); scan(w, "Projektseite " + p); }
    H.setTab("activity");
    for (const v of ["costs", "prompts"]) { (d.querySelector('[data-actview="' + v + '"]') as any).click(); await tick(150); scan(w, "activity " + v); }
    H.setTab("agents");
    for (const id of ["w1:p1", "w1:p2"]) {
      (d.querySelector('[data-agent="' + id + '"]') as any).click();
      await tick(150); scan(w, "Chat");
      for (const v of ["changes", "files", "terminal"]) { const b = d.querySelector('[data-view="' + v + '"]') as any; if (b) { b.click(); await tick(120); scan(w, v); } }
    }
    H.setTab("settings"); await tick(250);
    const secs = [...d.querySelectorAll(".ssec[data-sec]")].map((s: any) => s.dataset.sec);
    expect(secs.length).toBeGreaterThan(5);
    for (const s of secs) { H.openSec(s); await tick(60); scan(w, "Einstellungen " + s); }
  } finally { fake.LANG = "de"; SEC.local = false; await w.happyDOM.abort(); w.close(); }
  expect([...found]).toEqual([]);
}, 30_000);
