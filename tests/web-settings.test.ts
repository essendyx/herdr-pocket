// Web-Oberfläche: Einstellungen. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { toolsFor } from "../server/mcp.ts";
import { join } from "path";
import { eventually, boot, calls, fake, FakeWS, FEAT, key, openSettings, SEC, STATE, tick, until, useWebServer, voice, WEB } from "./helpers/web.ts";

useWebServer();

test("Hintergrund-KI: Felder der eigenen API nur bei Eigene API, sonst ein Hinweis; Überschrift auf Englisch", async () => {
  fake.AI_SET = { provider: "claude", effective: "claude", jobs: true, baseUrl: "http://192.168.30.55:11434/v1", model: "qwen3.5:9b", hasKey: true };
  try {
    const w = await openSettings();
    const d = w.document;
    const g = () => d.getElementById("aiGroup")!;
    // Claude gewählt: keine Felder, kein Speichern, kein Schlüssel löschen, aber der Hinweis auf die gespeicherte API
    expect(g().querySelector("#aiBase")).toBeNull();
    expect(g().querySelector("[data-ai-save]")).toBeNull();
    expect(g().querySelector("[data-ai-clear]")).toBeNull();
    expect(g().querySelector(".hint")!.textContent).toBe("Eigene API gespeichert, gerade nicht in Gebrauch: qwen3.5:9b auf 192.168.30.55:11434");
    expect([...g().querySelectorAll("[data-ai-prov]")].map((b: any) => b.textContent)).toContain("OpenCode");
    // Eigene API wählen: Felder mit den gespeicherten Werten, Adresse bleibt beim Speichern erhalten
    (g().querySelector('[data-ai-prov="openai"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect((g().querySelector("#aiBase") as any).value).toBe("http://192.168.30.55:11434/v1");
    expect(g().querySelector("[data-ai-clear]")).not.toBeNull();
    expect(g().querySelector(".hint")).toBeNull();
    // Zurück zu Claude: Adresse und Modell bleiben gespeichert, Felder verschwinden wieder
    (g().querySelector('[data-ai-prov="claude"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(fake.AI_SET).toMatchObject({ provider: "claude", baseUrl: "http://192.168.30.55:11434/v1", model: "qwen3.5:9b" });
    expect(g().querySelector("#aiBase")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.AI_SET = null; }
});

test("Hintergrund-KI auf Englisch: Überschrift und Hinweis übersetzt", async () => {
  fake.AI_SET = { provider: "auto", effective: "openai", jobs: false, baseUrl: "http://192.168.30.55:11434/v1", model: "qwen3.5:9b", hasKey: false };
  fake.LANG = "en";
  try {
    const w = await openSettings();
    const d = w.document;
    await new Promise(r => setTimeout(r, 50));
    const blk = d.getElementById("aiGroup")!.closest(".sblock")!;
    expect(blk.querySelector(".gh")!.textContent).toBe("Background AI");
    // Automatisch mit eigener API in Gebrauch: kein "nicht in Gebrauch"
    expect(blk.querySelector(".hint")!.textContent).toBe("Custom API: qwen3.5:9b at 192.168.30.55:11434");
    await w.happyDOM.abort(); w.close();
  } finally { fake.AI_SET = null; fake.LANG = "de"; }
});

test("Einstellungen in Bereichen: Übersicht am Handy, Bereich öffnen und zurück, Suche über alle Bereiche", async () => {
  const w = await boot(w => { try { w.sessionStorage.removeItem("herdr-setsec"); } catch (_) {} });
  const d = w.document;
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  const wrap = d.querySelector(".setwrap")!;
  const on = () => [...d.querySelectorAll(".ssec.on")].map((x: any) => x.dataset.sec);
  // Übersicht: neun Bereiche, keiner offen, Titel "Einstellungen"
  expect([...d.querySelectorAll(".snav")].map((b: any) => b.dataset.sset)).toEqual(["general", "notify", "models", "agents", "conn", "voice", "features", "data", "system"]);
  expect(on()).toEqual([]);
  expect(wrap.classList.contains("insec")).toBe(false);
  // Jede Gruppe steckt in genau einem Bereich
  for (const id of ["pushGroup", "tgGroup", "mailGroup", "aiGroup", "modelDefaultsGroup", "trustGroup", "sleepGroup", "voiceGroup", "ttsGroup", "featGroup", "bkGroup", "storeGroup", "doctorGroup", "updGroup"])
    expect(d.getElementById(id)?.closest(".ssec")).not.toBeNull();
  expect(d.getElementById("aiGroup")!.closest(".ssec")!.getAttribute("data-sec")).toBe("models");
  expect(d.querySelector('[data-clock="24"]')!.closest(".ssec")!.getAttribute("data-sec")).toBe("general");
  // Bereich öffnen: Titel wechselt, Zurück führt zur Übersicht
  (d.querySelector('[data-sset="notify"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(on()).toEqual(["notify"]);
  expect(wrap.classList.contains("insec")).toBe(true);
  expect(d.querySelector(".stitle")!.textContent).toBe("Benachrichtigungen");
  expect(w.sessionStorage.getItem("herdr-setsec")).toBe("notify");
  (d.querySelector(".sback") as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(on()).toEqual([]);
  expect(d.querySelector(".stitle")!.textContent).toBe("Einstellungen");
  // Suche: Treffer aus allen Bereichen, nur passende Gruppen und Zeilen
  const q = d.getElementById("sSearch") as any;
  q.value = "telegram"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(wrap.classList.contains("searching")).toBe(true);
  expect([...d.querySelectorAll(".ssec.shit")].map((x: any) => x.dataset.sec)).toEqual(["conn", "features"]);
  const tgBlock = d.getElementById("tgGroup")!.closest("details")! as any;
  expect(tgBlock.open).toBe(true);
  expect(tgBlock.classList.contains("snomatch")).toBe(false);
  expect(d.getElementById("mailGroup")!.closest("details")!.classList.contains("snomatch")).toBe(true);
  const featRows = [...d.querySelectorAll("#featGroup .row")].filter((r: any) => !r.classList.contains("snomatch"));
  expect(featRows.length).toBe(1);
  expect(featRows[0].textContent).toContain("Telegram");
  q.value = "gibtsnichtxyz"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect((d.querySelector(".snone") as any).hidden).toBe(false);
  q.value = ""; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(wrap.classList.contains("searching")).toBe(false);
  expect(d.querySelectorAll(".snomatch").length).toBe(0);
  expect(tgBlock.open).toBe(false);
  // Breit genug: Leiste links und immer ein Bereich offen (ohne Wahl der erste)
  Object.defineProperty(d.getElementById("p-main"), "clientWidth", { configurable: true, value: 1100 });
  w.dispatchEvent(new w.Event("resize"));
  expect(wrap.classList.contains("wide")).toBe(true);
  expect(on()).toEqual(["general"]);
  expect(d.querySelector('.snav[aria-current="page"]')!.getAttribute("data-sset")).toBe("general");
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen bleiben stehen, wenn ein Agent arbeitet: kein Neuaufbau, Eingabe und Scrollstand bleiben", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  const field = d.getElementById("vModel") as any;
  field.value = "halb getippt";
  const sc = d.querySelector("#p-main .scroll") as any; sc.scrollTop = 300;
  const busy = { ...STATE, agents: STATE.agents.map((a: any) => ({ ...a, status: "working" })) };
  FakeWS.last!.push({ type: "state", data: busy });
  // Neue Chat-Nachricht des offenen Agents (der Auslöser beim Springen)
  FakeWS.last!.push({ type: "feed", pane: "w1:p1" });
  await new Promise(r => setTimeout(r, 150));
  expect(d.getElementById("vModel")).toBe(field);
  expect((d.getElementById("vModel") as any).value).toBe("halb getippt");
  expect((d.querySelector("#p-main .scroll") as any).scrollTop).toBe(300);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen Spracheingabe: zeigt Anbieter, Modell und nur den Anfang des Schlüssels, Speichern schickt neuen Schlüssel", async () => {
  const w = await openSettings();
  const d = w.document;
  expect((d.getElementById("vBase") as any).value).toBe("https://api.groq.com/openai/v1");
  expect((d.getElementById("vModel") as any).value).toBe("whisper-large-v3-turbo");
  expect((d.getElementById("vKey") as any).value).toBe("");
  expect((d.getElementById("vKey") as any).placeholder).toContain("gsk_…1234");
  expect(d.getElementById("voiceGroup")!.textContent).toContain("aus dem Dienst");
  // Vorlage OpenAI füllt Adresse und Modell
  (d.querySelector('[data-vpreset="openai"]') as any).click();
  expect((d.getElementById("vBase") as any).value).toBe("https://api.openai.com/v1");
  (d.getElementById("vKey") as any).value = "sk-neu-9999";
  calls.length = 0;
  (d.querySelector("[data-vsave]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  const put = calls.find(c => c.p === "/api/settings/voice" && c.m === "PUT")!;
  expect(put.body).toEqual({ baseUrl: "https://api.openai.com/v1", model: "whisper-1", language: "de", key: "sk-neu-9999" });
  expect((d.getElementById("vKey") as any).value).toBe("");
  expect(d.getElementById("voiceGroup")!.textContent).toContain("aus der App");
  calls.length = 0;
  (d.querySelector("[data-vtest]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.some(c => c.p === "/api/settings/voice/test")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Stimme, Telegram und Anhänge", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(d.getElementById("ttsGroup")!.textContent).toContain("Browser-Stimme");
  expect(d.getElementById("storeGroup")!.textContent).toContain("3 Dateien (4,5 MB), 12 Bilder (21,0 MB)");
  calls.length = 0;
  // KI und Modell fürs Gespräch: alle KIs wählbar, gespeichert mit KI und Modell
  const tp = d.getElementById("tPick") as any;
  tp.value = "codex|gpt-6-luna"; tp.dispatchEvent(new w.Event("change", { bubbles: true }));
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/tts")!.body).toMatchObject({ talkEngine: "codex", talkModels: { codex: "gpt-6-luna" }, voice: "marin" });
  (d.getElementById("gToken") as any).value = "123:abc";
  (d.querySelector("[data-gsave]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/telegram")!.body).toEqual({ token: "123:abc" });
  // Gruppen: Standard markiert, andere als Standard setzen, testen, hinzufügen, entfernen mit Rückfrage
  const tg = d.getElementById("tgGroup")!;
  expect(tg.textContent).toContain("Allgemein");
  expect(tg.querySelector(".tgdef")!.closest(".row")!.textContent).toContain("Allgemein");
  (tg.querySelector('[data-gdef="-2"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/telegram").at(-1)!.body).toEqual({ chat: "-2" });
  (d.querySelector('#tgGroup [data-gtest="-1"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p === "/api/settings/telegram/test")!.body).toEqual({ chat: "-1" });
  (d.getElementById("gNew") as any).value = "-3";
  (d.querySelector("#tgGroup [data-gadd]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/settings/telegram/groups")!.body).toEqual({ id: "-3" });
  expect(d.getElementById("tgGroup")!.textContent).toContain("Neue Gruppe");
  const delBtn = d.querySelector('#tgGroup [data-gdel="-2"]') as any;
  delBtn.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  delBtn.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "DELETE")!.p).toBe("/api/settings/telegram/groups/-2");
  (d.querySelector('[data-store-days="7"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/storage")!.body).toEqual({ days: 7 });
  await w.happyDOM.abort(); w.close();
});

test("Telegram: Token löschen fragt nach, Standardgruppe entfernen fragt nach der neuen", async () => {
  const w = await boot();
  const d = w.document, tg = () => d.getElementById("tgGroup")!;
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  await until(() => d.querySelector("[data-gclear]"));
  calls.length = 0;
  (d.querySelector("[data-gclear]") as any).click();
  expect(d.getElementById("sheetHost")!.textContent).toContain("Bot-Token löschen?");
  expect(calls.some(c => c.m === "PUT")).toBe(false);
  (d.querySelector('#sheetHost [data-act="0"]') as any).click();
  await until(() => calls.some(c => c.m === "PUT"));
  expect(calls.find(c => c.m === "PUT")).toMatchObject({ p: "/api/settings/telegram", body: { clearKey: true } });
  await until(() => tg().querySelector('[data-gdel="-1"]'));
  (tg().querySelector('[data-gdel="-1"]') as any).click();
  const host = d.getElementById("sheetHost")!;
  expect(host.textContent).toContain("Standardgruppe „Allgemein“ entfernen?");
  expect(host.textContent).toContain("neuer Standard:");
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  (host.querySelector('[data-act="0"]') as any).click();
  await until(() => calls.some(c => c.m === "DELETE"));
  expect(calls.find(c => c.m === "DELETE")).toMatchObject({ p: "/api/settings/telegram/groups/-1", body: { next: "-2" } });
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Speicherplatz zeigt freien Platz und Caches, ein Klick leert sie", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  const g = () => d.getElementById("diskGroup")!;
  for (let i = 0; i < 50 && !g().textContent!.includes("npm"); i++) await new Promise(r => setTimeout(r, 20));
  expect(g().textContent).toContain("4,0 GB von 123,0 GB frei");
  expect(g().querySelector(".lamp.warn")).not.toBeNull();
  expect(g().textContent).toContain("~/.npm/_cacache");
  const btn = g().querySelector("[data-caches-clean]") as any;
  expect(btn.textContent).toBe("Caches leeren (8,0 GB)");
  calls.length = 0;
  btn.click();
  for (let i = 0; i < 50 && !g().textContent!.includes("12,0 GB"); i++) await new Promise(r => setTimeout(r, 20));
  expect(calls.filter(c => c.p === "/api/settings/caches/clean").map(c => c.m)).toEqual(["POST"]);
  expect(g().textContent).toContain("12,0 GB von 123,0 GB frei");
  expect(g().querySelector(".lamp.ok")).not.toBeNull();
  expect((g().querySelector("[data-caches-clean]") as any).disabled).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Nicht eingerichtete Bausteine sind ausgeblendet: Agents, Telegram, Browser, Suche, Mail", async () => {
  const st = STATE as any, was = st.features, wb = st.browser;
  st.features = { kinds: ["claude", "opencode"], localModel: "Qwen 3.5 9B", telegram: false, mail: false, search: false, gh: false };
  st.browser = false;
  try {
    let w = await boot();
    let d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll("#kindChips [data-kind]")].map((b: any) => b.dataset.kind)).toEqual(["claude", "opencode", "shell"]);
    (d.querySelector('#kindChips [data-kind="opencode"]') as any).click();
    expect(d.getElementById("kindHint")!.textContent).toContain("OpenCode mit den Modellen");
    await w.happyDOM.abort(); w.close();
    w = await boot(); d = w.document;
    (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 80));
    expect(d.getElementById("tgGroup")).toBeNull();
    expect(d.getElementById("browserSetGroup")).toBeNull();
    expect(d.getElementById("voiceGroup")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
    w = await boot(); d = w.document;
    const q = d.getElementById("q") as any;
    q.value = "login"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
    await new Promise(r => setTimeout(r, 50));
    expect(d.querySelector("[data-tsearch]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; st.browser = wb; }
});

test("Einstellungen Funktionen: Telegram geht erst aus, wenn kein Auftrag es mehr nutzt", async () => {
  const f = FEAT as any;
  f.telegramJobs = ["Morgen-Briefing", "Radios"];
  try {
    const w = await openSettings();
    const d = w.document;
    const sw = () => d.querySelector('#featGroup [data-feat="telegram"]') as any;
    calls.length = 0;
    sw().click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.some(c => c.p === "/api/settings/features" && c.m === "PUT")).toBe(false);
    expect(sw().getAttribute("aria-checked")).toBe("true");
    const sheet = d.querySelector("#sheetHost .sheet")!;
    expect(sheet.textContent).toContain("Telegram ist noch in 2 Aufträgen an");
    expect(sheet.textContent).toContain("Morgen-Briefing, Radios");
    // Der Knopf führt zu den Aufträgen
    ([...sheet.querySelectorAll("button")].find((b: any) => b.textContent === "Zu den Aufträgen") as any).click();
    await new Promise(r => setTimeout(r, 80));
    expect(d.querySelector(".jcard")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
    // Kein Auftrag mehr mit Telegram: der Schalter speichert wie sonst
    f.telegramJobs = [];
    const w2 = await openSettings();
    calls.length = 0;
    (w2.document.querySelector('#featGroup [data-feat="telegram"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p === "/api/settings/features" && c.m === "PUT")!.body).toEqual({ telegram: false });
    await w2.happyDOM.abort(); w2.close();
  } finally { delete f.telegramJobs; f.features.telegram = true; }
});

test("Einstellungen Funktionen: an- und abschalten, nicht Installiertes grau", async () => {
  const w = await openSettings();
  const d = w.document;
  const g = d.getElementById("featGroup")!;
  const sw = (k: string) => g.querySelector('[data-feat="' + k + '"]') as any;
  expect(sw("kind:codex").disabled).toBe(true);
  expect(g.textContent).toContain("nicht installiert, einrichten mit install.sh");
  expect(sw("browser").disabled).toBe(true);
  expect(sw("usage").disabled).toBe(true);
  expect(sw("telegram").getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  sw("kind:opencode").click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings/features" && c.m === "PUT")!.body).toEqual({ kinds: ["claude", "opencode"] });
  calls.length = 0;
  sw("answers").click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings/features" && c.m === "PUT")!.body).toEqual({ answers: true });
  expect(sw("answers").getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  sw("kind:codex").click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p === "/api/settings/features" && c.m === "PUT")).toBe(false);
  await w.happyDOM.abort(); w.close();
  FEAT.features.kinds = ["claude"]; FEAT.answers = { state: "aus", agents: { claude: "aus", opencode: "aus" } };
});

test("Anmeldung: ohne eigene Anmeldung kein Abschnitt; mit ihr Warnung, QR-Code und Bestätigung", async () => {
  SEC.local = false;
  let w = await openSettings();
  await new Promise(r => setTimeout(r, 150));
  expect((w.document.getElementById("secWrap") as any).hidden).toBe(true);
  SEC.local = true; SEC.state = { configured: true, totp: false, passkeys: [] };
  w = await openSettings();
  await new Promise(r => setTimeout(r, 150));
  const d = w.document;
  expect((d.getElementById("secWrap") as any).hidden).toBe(false);
  expect(d.getElementById("secGroup")!.textContent).toContain("Nur mit dem Passwort geschützt");
  (d.querySelector("[data-sec-totp]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(d.getElementById("qr")).toBeTruthy();
  expect(d.querySelector(".secret")!.textContent).toBe("JBSW Y3DP EHPK 3PXP");
  (d.getElementById("sCode") as any).value = "123456";
  // Einrichten nur mit dem aktuellen Passwort
  (d.getElementById("sPwC") as any).value = "mein passwort 1";
  calls.length = 0;
  (d.querySelector("[data-sec-totp-ok]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/auth/totp/confirm")!.body).toEqual({ code: "123456", password: "mein passwort 1" });
  expect(d.getElementById("secGroup")!.textContent).toContain("Eingerichtet");
  expect(d.getElementById("secGroup")!.textContent).not.toContain("Nur mit dem Passwort");
  SEC.local = false;
});

test("Anmeldung: Passkey entfernen und hinzufügen fragen nach dem aktuellen Passwort", async () => {
  SEC.local = true; SEC.state = { configured: true, password: true, totp: true, passkeys: [{ id: "a".repeat(20), name: "Pixel", created: Date.now(), used: 0 }] };
  try {
    const w = await boot(w => { w.PublicKeyCredential = function () {}; });
    const d = w.document;
    (d.querySelector('[data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 200));
    calls.length = 0;
    (d.querySelector("[data-sec-pk-del]") as any).click();
    await tick(30);
    const inp = d.getElementById("sheetIn") as any;
    expect(inp.getAttribute("type")).toBe("password");
    expect(d.getElementById("sheetHost")!.textContent).toContain("Passkey entfernen?");
    expect(calls.some(c => c.m === "DELETE")).toBe(false);
    inp.value = "mein passwort 1";
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Entfernen") as any).click();
    await tick(80);
    const c = calls.find(c => c.m === "DELETE" && c.p.startsWith("/api/auth/passkey/"))!;
    expect(c.body).toEqual({ password: "mein passwort 1" });
    expect(d.getElementById("secGroup")!.textContent).not.toContain("Pixel");
    // Hinzufügen: erst der Dialog mit Passwort, dann gehen die Optionen mit Passwort an den Server
    calls.length = 0;
    (d.querySelector("[data-sec-pk-add]") as any).click();
    await tick(30);
    await eventually(() => expect(calls.some(c => c.p === "/api/auth/passkey/register-options")).toBe(false));
    (d.getElementById("sheetIn") as any).value = "mein passwort 1";
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Weiter") as any).click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/auth/passkey/register-options")!.body).toEqual({ password: "mein passwort 1" }));
    await w.happyDOM.abort(); w.close();
  } finally { SEC.local = false; SEC.state = { configured: true, totp: false, passkeys: [] }; }
});

test("Sichern: Import prüft erst und fragt nach dem Passwort für Geheimnisse, Export mit Passwort", async () => {
  const w = await openSettings();
  const d = w.document;
  calls.length = 0;
  // Datei wählen: verschlüsselte Geheimnisse, also zuerst ohne Passwort geprüft
  (d.querySelector("[data-bk-pick]") as any).click();
  const inp = d.getElementById("bkFile") as any;
  Object.defineProperty(inp, "files", { value: [new w.File([JSON.stringify({ format: "herdr-export", version: 1, files: {}, secrets: { data: "x" } })], "herdr-export.json")] });
  inp.onchange();
  await new Promise(r => setTimeout(r, 150));
  expect(d.getElementById("bkGroup")!.textContent).toContain("Geheimnisse werden übersprungen");
  expect(d.getElementById("bkInPw")).toBeTruthy();
  (d.getElementById("bkInPw") as any).value = "dateipasswort1";
  (d.querySelector("[data-bk-check]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(d.getElementById("bkGroup")!.textContent).toContain("2 Aufträge, mit Geheimnissen");
  (d.querySelector("[data-bk-import]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/backup/import")!.body.password).toBe("dateipasswort1");
  // Export zuletzt: der Download-Link würde die Testseite verlassen
  (d.querySelector("[data-bk-sec]") as any).click();
  (d.getElementById("bkPw") as any).value = "dateipasswort1";
  (d.querySelector("[data-bk-export]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/backup/export")!.body).toEqual({ secrets: true, password: "dateipasswort1" });
});

test("Darstellung: Automatisch, Hell oder Dunkel in den Einstellungen, für alle Geräte gemerkt", async () => {
  const w = await boot();
  const d = w.document, root = d.documentElement;
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 200));
  expect(d.querySelector('[data-theme-set="auto"]')!.getAttribute("aria-pressed")).toBe("true");
  expect(root.dataset.theme).toBeUndefined();
  (d.querySelector('[data-theme-set="dark"]') as any).click();
  expect(root.dataset.theme).toBe("dark");
  expect(w.localStorage.getItem("herdr-theme")).toBe("dark");
  await new Promise(r => setTimeout(r, 50));
  expect([...calls].reverse().find(c => c.p === "/api/settings" && c.m === "PUT")!.body.theme).toBe("dark");
  expect(d.querySelector('[data-theme-set="dark"]')!.getAttribute("aria-pressed")).toBe("true");
  expect(d.querySelector('[data-theme-set="auto"]')!.getAttribute("aria-pressed")).toBe("false");
  (d.querySelector('[data-theme-set="light"]') as any).click();
  expect(root.dataset.theme).toBe("light");
  // Beim nächsten Laden setzt theme.js die Wahl, bevor etwas gezeichnet wird
  delete root.dataset.theme;
  (w as any).eval(await Bun.file(join(WEB, "theme.js")).text());
  expect(root.dataset.theme).toBe("light");
  (d.querySelector('[data-theme-set="auto"]') as any).click();
  expect(root.dataset.theme).toBeUndefined();
  expect(w.localStorage.getItem("herdr-theme")).toBeNull();
});

test("Einstellungen: Neuzeichnen anderer Gruppen lässt ungespeicherte Eingaben und Fokus stehen", async () => {
  const w = await openSettings();
  const d = w.document;
  await tick(150);
  const k = d.getElementById("tKey") as any;
  k.focus(); k.value = "sk-ungespeichert";
  const m = d.getElementById("vModel") as any;
  m.value = "mein-modell";
  // Speicherdauer ändern zeichnet alle Gruppen neu
  (d.querySelector('[data-store-days="7"]') as any).click();
  await tick(100);
  await eventually(() => {
    expect((d.getElementById("tKey") as any).value).toBe("sk-ungespeichert");
    expect((d.getElementById("vModel") as any).value).toBe("mein-modell");
    expect(d.activeElement && (d.activeElement as any).id).toBe("tKey");
  });
  // Speichern der Gruppe zeigt wieder den Stand vom Server
  (d.querySelector("[data-tsave]") as any).click();
  await tick(100);
  await eventually(() => {
    expect((d.getElementById("tKey") as any).value).toBe("");
    expect((d.getElementById("vModel") as any).value).toBe("mein-modell");
  });
  await w.happyDOM.abort(); w.close();
});

test("Ordner-Vertrauen selbst bestätigen: Schalter in den Einstellungen, PUT schickt autoTrust", async () => {
  const w = await openSettings();
  const d = w.document;
  await tick(100);
  const sw = d.querySelector('[data-sw="autoTrust"]') as any;
  expect(sw).not.toBeNull();
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(d.getElementById("trustGroup")!.textContent).toContain("Diesem Ordner vertrauen?");
  calls.length = 0;
  sw.click();
  await tick(30);
  await eventually(() => expect(sw.getAttribute("aria-checked")).toBe("true"));
  const put = calls.find(c => c.p === "/api/settings" && c.m === "PUT")!;
  expect(put.body).toEqual({ autoTrust: true });
  await w.happyDOM.abort(); w.close();
});

test("Stummschalten je Agent: Menüeintrag schickt muted, stumme Karte zeigt ein Symbol", async () => {
  const w = await boot();
  const d = w.document;
  expect(d.querySelector('.card[data-card="w1:p2"] .mutemark')).toBeNull();
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-agent-menu]") as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Stumm") as any;
  expect(b).not.toBeUndefined();
  calls.length = 0;
  b.click();
  await tick(60);
  await eventually(() => expect(calls.find(c => c.p === "/api/agents/w1:p2/mute")).toEqual({ m: "PUT", p: "/api/agents/w1:p2/mute", body: { muted: true } }));
  await w.happyDOM.abort(); w.close();
  const a = STATE.agents[1] as any;
  a.muted = true;
  try {
    const w2 = await boot();
    const d2 = w2.document;
    const mk = d2.querySelector('.card[data-card="w1:p2"] .mutemark') as any;
    expect(mk).not.toBeNull();
    expect(mk.getAttribute("title")).toBe("Mitteilungen aus");
    expect(d2.querySelector('.card[data-card="w1:p1"] .mutemark')).toBeNull();
    (d2.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d2.querySelector("[data-agent-menu]") as any).click();
    const on = [...d2.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Laut") as any;
    calls.length = 0;
    on.click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/agents/w1:p2/mute")!.body).toEqual({ muted: false }));
    await w2.happyDOM.abort(); w2.close();
  } finally { delete a.muted; }
});

test("Einstellungen: Systemzustand mit Ampel und Hinweis, Neu prüfen lädt erneut", async () => {
  calls.length = 0;
  const w = await openSettings();
  const d = w.document;
  await tick(60);
  const g = d.getElementById("doctorGroup")!;
  const rows = [...g.querySelectorAll(".dcheck")] as any[];
  expect(rows.length).toBe(3);
  expect(rows.map(r => r.querySelector(".lamp").className)).toEqual(["lamp ok", "lamp warn", "lamp error"]);
  expect(rows[1].textContent).toContain("Noch 8 GB frei");
  expect(rows[1].querySelector("small").textContent).toBe("Bald aufräumen, Chrome und Updates brauchen mehrere GB");
  expect(rows[2].querySelector("small").textContent).toBe("Einrichtungsassistent öffnen <b>");
  expect(rows[0].querySelector("small")).toBeNull();
  expect(g.textContent).toContain("1 Fehler, 1 Warnung");
  const n = calls.filter(c => c.p === "/api/doctor").length;
  expect(n).toBe(1);
  (g.querySelector("[data-doctor-run]") as any).click();
  await tick(60);
  await eventually(() => expect(calls.filter(c => c.p === "/api/doctor").length).toBe(2));
  await w.happyDOM.abort(); w.close();
});

test("Systemzustand: Browser neu starten direkt an der Browser-Zeile, Lade-Zustand, neu prüfen, Fehler sichtbar", async () => {
  let up = false;
  fake.DOCTOR = () => [{ id: "herdr", level: "ok", text: "herdr läuft und antwortet" },
    up ? { id: "browser", level: "ok", text: "Browser für die Agents läuft" } : { id: "browser", level: "error", text: "Browser ist eingeschaltet, antwortet aber nicht", hint: "Einstellungen, Browser neu starten" }];
  fake.bhealth = { ok: false, page: false, stream: "unbekannt" };
  fake.bhealthAfter = { ok: true, page: true, stream: "ok" };
  try {
    calls.length = 0;
    (STATE as any).browser = true;
    const w: any = await openSettings();
    (STATE as any).browser = false;
    w.HerdrApp.browserTest.wait = 30;
    const d = w.document;
    await tick(60);
    const g = d.getElementById("doctorGroup")!;
    const btn = () => g.querySelector("[data-doctor-brestart]") as any;
    // Nur die Browser-Zeile hat den Knopf
    expect(g.querySelectorAll("[data-doctor-brestart]").length).toBe(1);
    expect(btn().closest(".dcheck").textContent).toContain("antwortet aber nicht");
    // Fehler: ein Tipp startet sofort, Knopf gesperrt, solange der Neustart läuft
    up = true;
    btn().click();
    await tick(10);
    await eventually(() => {
      expect(btn().disabled).toBe(true);
      expect(btn().textContent).toBe("Startet neu …");
    });
    const n = calls.filter(c => c.p === "/api/doctor").length;
    await tick(120);
    await eventually(() => {
      expect(calls.filter(c => c.p === "/api/settings/browser/restart").length).toBe(1);
      expect(calls.filter(c => c.p === "/api/doctor").length).toBe(n + 1);
      expect(btn().disabled).toBe(false);
      expect(btn().textContent).toBe("Browser neu starten");
      expect(g.querySelector(".dcheck .lamp.error")).toBeNull();
    });
    // Browser läuft: erst nach dem zweiten Tipp; Fehler des Servers steht in der Zeile
    fake.brestartFail = "Neustart ging nicht: kaputt";
    calls.length = 0;
    btn().click();
    await tick(20);
    await eventually(() => {
      expect(calls.some(c => c.p === "/api/settings/browser/restart")).toBe(false);
      expect(btn().textContent).toBe("Wirklich neu starten?");
    });
    btn().click();
    await tick(120);
    await eventually(() => {
      expect(calls.filter(c => c.p === "/api/settings/browser/restart").length).toBe(1);
      expect(g.querySelector(".derr")!.textContent).toBe("Neustart ging nicht: kaputt");
      expect(btn().disabled).toBe(false);
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.DOCTOR = null; fake.bhealth = null; fake.bhealthAfter = null; fake.brestartFail = null; }
});

test("Einstellungen: Push-Details schalten notify.detail, Vorgabe aus, nur die Änderung geht mit", async () => {
  const w = await openSettings();
  const d = w.document;
  const sw = d.querySelector('[data-sw="detail"]') as any;
  expect(sw).not.toBeNull();
  expect(sw.getAttribute("aria-checked")).toBe("false");
  calls.length = 0;
  sw.click();
  await tick(40);
  await eventually(() => expect(sw.getAttribute("aria-checked")).toBe("true"));
  let put = calls.find(c => c.p === "/api/settings" && c.m === "PUT")!;
  expect(put.body).toEqual({ notify: { detail: true } });
  calls.length = 0;
  (d.querySelector('[data-sw="done"]') as any).click();
  await tick(40);
  put = calls.find(c => c.p === "/api/settings" && c.m === "PUT")!;
  expect(put.body).toEqual({ notify: { done: false } });
  calls.length = 0;
  sw.click();
  await tick(40);
  await eventually(() => {
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body.notify.detail).toBe(false);
  });
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Schlüssel- und Passwortfelder mit autocomplete=new-password (Chrome füllt sonst gespeicherte Passwörter ein)", async () => {
  const w = await boot();
  const d = w.document;
  const t = [...d.querySelectorAll(".tabbar button, .tabbar a")].find((x: any) => /Einstellungen|Settings/.test(x.textContent)) as any;
  t.click();
  for (let i = 0; i < 200 && d.querySelectorAll('input[type="password"]').length < 2; i++) await tick(20);
  const pw = [...d.querySelectorAll('input[type="password"]')] as any[];
  expect(pw.length).toBeGreaterThanOrEqual(2);
  for (const i of pw) expect(i.id + "=" + i.getAttribute("autocomplete")).toBe(i.id + "=new-password");
  await w.happyDOM.abort(); w.close();
}, 15_000);

test("Fernsteuerung (MCP): Anleitung mit Rückruf-Adressen, Speichern, Prüfen, Stufe erst nach der Einrichtung", async () => {
  fake.MCP = { available: true, configured: false, mode: "read", url: "", urlFrom: "", audHint: "", audFrom: "", team: "https://team.cloudflareaccess.com", callbacks: ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"], target: "127.0.0.1:7683", suggest: "https://mcp-herdr.example.com/mcp" };
  try {
    const w = await openSettings();
    const d = w.document;
    const g = () => d.getElementById("mcpGroup")!;
    for (let i = 0; i < 50 && !g().textContent!.includes("Redirect"); i++) await tick(20);
    expect(g().querySelector('[data-copy="https://claude.ai/api/mcp/auth_callback"]')).not.toBeNull();
    expect(g().textContent).toContain("127.0.0.1:7683");
    expect(g().querySelector("[data-mcp-mode]")).toBeNull();
    (d.getElementById("mcpUrl") as any).value = "https://mcp.example.com/mcp";
    (d.getElementById("mcpAud") as any).value = "a".repeat(64);
    (g().querySelector("[data-mcp-save]") as any).click();
    await tick(60);
    await eventually(() => {
      expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings/mcp")!.body).toEqual({ url: "https://mcp.example.com/mcp", aud: "a".repeat(64) });
      expect(g().querySelectorAll("[data-mcp-mode]").length).toBe(3);
    });
    (g().querySelector("[data-mcp-check]") as any).click();
    await tick(80);
    await eventually(() => {
      expect(g().querySelector(".mcpcheck")!.textContent).toContain("✗");
      expect(g().textContent).toContain("Dynamic Client Registration");
    });
    (g().querySelector('[data-mcp-mode="full"]') as any).click();
    await tick(40);
    await eventually(() => expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/mcp").at(-1)!.body).toEqual({ mode: "full" }));
    // Werkzeugliste je Stufe, Obergrenze nur bei Lesen und steuern
    // Die Oberfläche nennt jedes Werkzeug des Servers
    expect([...g().querySelectorAll(".mcptools li code")].map((x: any) => x.textContent)).toEqual(toolsFor("full").map(t => t.name));
    expect(g().querySelector(".mcptools li.on code")).not.toBeNull();
    expect([...g().querySelectorAll(".mcptools li.on code")].map((x: any) => x.textContent)).toContain("start_agent");
    expect([...g().querySelectorAll(".mcptools li.on code")].map((x: any) => x.textContent)).toContain("stop_agent");
    expect([...g().querySelectorAll(".mcptools li.on code")].map((x: any) => x.textContent)).toContain("search");
    (g().querySelector('[data-mcp-max="30"]') as any).click();
    await tick(40);
    await eventually(() => expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/mcp").at(-1)!.body).toEqual({ maxAgents: 30 }));
    expect(g().querySelector('[data-mcp-max="30"]')!.getAttribute("aria-pressed")).toBe("true");
    // Automatisch beenden (steht unter Agents): Leerlauf wählen, dann den Umfang
    const ac = () => d.getElementById("autoCloseGroup")!;
    expect(ac().querySelector('[data-mcp-auto="0"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(ac().querySelector("[data-mcp-auto-scope]")).toBeNull();
    (ac().querySelector('[data-mcp-auto="3"]') as any).click();
    await tick(40);
    await eventually(() => expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/mcp").at(-1)!.body).toEqual({ autoClose: { hours: 3, scope: "mcp" } }));
    expect(ac().querySelector('[data-mcp-auto="3"]')!.getAttribute("aria-pressed")).toBe("true");
    (ac().querySelector('[data-mcp-auto-scope="all"]') as any).click();
    await tick(40);
    await eventually(() => expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/mcp").at(-1)!.body).toEqual({ autoClose: { hours: 3, scope: "all" } }));
    // Größte Datei der Suche: Vorgabe 10 MB, auch wenn ein älterer Server nichts meldet
    expect([...g().querySelectorAll("[data-mcp-file]")].map((x: any) => x.textContent)).toEqual(["1 MB", "5 MB", "10 MB", "20 MB", "50 MB"]);
    expect(g().querySelector('[data-mcp-file="10"]')!.getAttribute("aria-pressed")).toBe("true");
    (g().querySelector('[data-mcp-file="50"]') as any).click();
    await tick(40);
    await eventually(() => expect(calls.filter(c => c.m === "PUT" && c.p === "/api/settings/mcp").at(-1)!.body).toEqual({ searchMaxFileMb: 50 }));
    expect(g().querySelector('[data-mcp-file="50"]')!.getAttribute("aria-pressed")).toBe("true");
    await w.happyDOM.abort(); w.close();
  } finally { fake.MCP = null; }
});

test("Fernsteuerung (MCP): keine Browser-Steuerung, auch wenn der Server noch browser: full meldet", async () => {
  fake.MCP = { available: true, configured: true, mode: "full", browser: "full", maxAgents: 20, url: "https://mcp.example.com/mcp", urlFrom: "app", audHint: "…aaaaaa", audFrom: "app", team: "https://team.cloudflareaccess.com", callbacks: [], target: "127.0.0.1:7683", suggest: "" };
  try {
    const w = await openSettings();
    const d = w.document;
    const g = () => d.getElementById("mcpGroup")!;
    for (let i = 0; i < 50 && !g().querySelector("[data-mcp-mode]"); i++) await tick(20);
    expect(g().querySelectorAll("[data-mcp-mode]").length).toBe(3);
    expect(g().querySelector("[data-mcp-browser]")).toBeNull();
    expect(g().querySelector(".mcpbrowser")).toBeNull();
    expect(g().textContent).not.toContain("Browser steuern");
    expect([...g().querySelectorAll(".mcptools li code")].map((x: any) => x.textContent).filter((n: string) => n.startsWith("browser_"))).toEqual([]);
    await w.happyDOM.abort(); w.close();
  } finally { fake.MCP = null; }
});

test("Fernsteuerung (MCP): mit OIDC (Keycloak) aus der Umgebung Anmeldeserver, Prüfen und Stufe, keine Felder", async () => {
  fake.MCP = { available: true, configured: true, auth: "oidc", mode: "read", maxAgents: 20, url: "https://alfred-mcp.example.com/mcp", urlFrom: "env",
    oidc: { issuer: "https://kc.example.com/realms/alfred", audience: ["https://alfred-mcp.example.com/mcp"], clients: ["claude-alfred"], users: 1 } };
  try {
    const w = await openSettings();
    const d = w.document;
    const g = () => d.getElementById("mcpGroup")!;
    for (let i = 0; i < 50 && !g().textContent!.includes("OIDC"); i++) await tick(20);
    expect(g().textContent).toContain("Eingerichtet über OIDC");
    expect(g().textContent).toContain("https://kc.example.com/realms/alfred");
    expect(g().textContent).toContain("claude-alfred");
    expect(g().textContent).toContain("alfred:write");
    expect(g().querySelector('[data-copy="https://alfred-mcp.example.com/mcp"]')).not.toBeNull();
    expect(g().querySelector("[data-mcp-edit]")).toBeNull();
    expect(d.getElementById("mcpAud")).toBeNull();
    expect(g().querySelectorAll("[data-mcp-mode]").length).toBe(3);
    expect(g().querySelector("[data-mcp-check]")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.MCP = null; }
});

test("Fernsteuerung (MCP): ohne Cloudflare Access nur ein Hinweis", async () => {
  fake.MCP = { available: false, configured: false, mode: "read" };
  try {
    const w = await openSettings();
    const d = w.document;
    const g = () => d.getElementById("mcpGroup")!;
    for (let i = 0; i < 50 && !g().textContent!.includes("Cloudflare"); i++) await tick(20);
    expect(g().textContent).toContain("Cloudflare Access");
    expect(d.getElementById("mcpUrl")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.MCP = null; }
});

test("Fernsteuerung (MCP): eingerichtet über den Server zeigt nur Status, Einrichtung erst auf Wunsch", async () => {
  fake.MCP = { available: true, configured: true, mode: "read", url: "https://mcp.example.com/mcp", urlFrom: "env", audHint: "…abc123", audFrom: "env", team: "https://team.cloudflareaccess.com", callbacks: ["https://claude.ai/api/mcp/auth_callback"], target: "127.0.0.1:7683", suggest: "" };
  try {
    const w = await openSettings();
    const d = w.document;
    const g = () => d.getElementById("mcpGroup")!;
    for (let i = 0; i < 50 && !g().textContent!.includes("Eingerichtet"); i++) await tick(20);
    expect(g().textContent).toContain("https://mcp.example.com/mcp");
    expect(g().textContent).toContain("aus der Einrichtung des Servers");
    expect(g().querySelector('[data-copy="https://mcp.example.com/mcp"]')).not.toBeNull();
    expect(d.getElementById("mcpAud")).toBeNull();
    // Nur lesen: start_agent und send_message aus, list_projects an, keine Obergrenze
    const onNames = [...g().querySelectorAll(".mcptools li.on code")].map((x: any) => x.textContent);
    expect(onNames).toContain("list_projects");
    for (const t of ["agent_summary", "agent_diff", "usage"]) expect(onNames).toContain(t);
    expect(onNames).not.toContain("start_agent");
    expect(g().querySelector("[data-mcp-max]")).toBeNull();
    (g().querySelector("[data-mcp-edit]") as any).click();
    await tick(40);
    await eventually(() => {
      expect(d.getElementById("mcpAud")).not.toBeNull();
      expect(g().textContent).toContain("Application Audience (AUD) Tag");
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.MCP = null; }
});

test("Einstellungen: Teilagents je Vorhaben wählt 3, 5 oder 10 und speichert mit PUT /api/missions/limit", async () => {
  fake.MISSIONS = { limit: 5, limits: [3, 5, 10], missions: [] };
  try {
    const w = await openSettings();
    const d = w.document;
    await tick(60);
    const g = () => d.getElementById("leadGroup")!;
    expect(g().closest(".ssec")!.getAttribute("data-sec")).toBe("agents");
    expect([...g().querySelectorAll("[data-lead-limit]")].map((b: any) => b.textContent)).toEqual(["3", "5", "10"]);
    expect(g().querySelector('[data-lead-limit="5"]')!.getAttribute("aria-pressed")).toBe("true");
    (g().querySelector('[data-lead-limit="10"]') as any).click();
    await tick(60);
    await eventually(() => expect(calls.filter(c => c.m === "PUT" && c.p === "/api/missions/limit").at(-1)!.body).toEqual({ limit: 10 }));
    expect(g().querySelector('[data-lead-limit="10"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(g().querySelector('[data-lead-limit="5"]')!.getAttribute("aria-pressed")).toBe("false");
    await w.happyDOM.abort(); w.close();
  } finally { fake.MISSIONS = null; }
});

test("Einstellungen auf Englisch: Teilagents je Vorhaben übersetzt", async () => {
  fake.MISSIONS = { limit: 3, limits: [3, 5, 10], missions: [] };
  fake.LANG = "en";
  try {
    const w = await openSettings();
    const d = w.document;
    await tick(60);
    const g = d.getElementById("leadGroup")!;
    expect(g.closest(".sblock")!.querySelector(".gh")!.textContent).toBe("Limits");
    expect(g.querySelector(".lbl")!.childNodes[0].textContent).toBe("Sub-agents per mission");
    expect(g.querySelector('[data-lead-limit="3"]')!.getAttribute("aria-pressed")).toBe("true");
    await w.happyDOM.abort(); w.close();
  } finally { fake.MISSIONS = null; fake.LANG = "de"; }
});

test("Einstellungen: Standard-Effort je Modell wählen und zurücksetzen", async () => {
  fake.EFFORTS = { claude: { sonnet: "low" } };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
    await until(() => !!d.querySelector('[data-effort-default="claude|opus"]'));
    const sel = (k: string) => d.querySelector('[data-effort-default="' + k + '"]') as any;
    expect(sel("claude|sonnet").value).toBe("low");
    expect(sel("claude|opus").value).toBe("");
    // Nur Modelle mit Effort-Stufen
    expect(sel("opencode|litellm/qwen")).toBeNull();
    const put = async (k: string, v: string) => { calls.length = 0; sel(k).value = v; sel(k).dispatchEvent(new w.Event("change", { bubbles: true })); await until(() => calls.some(c => c.m === "PUT" && c.p === "/api/settings")); return calls.find(c => c.m === "PUT" && c.p === "/api/settings")!.body.effortDefaults; };
    expect(await put("claude|opus", "medium")).toEqual({ claude: { opus: "medium" } });
    await tick();
    expect(await put("claude|sonnet", "")).toEqual({ claude: { sonnet: "" } });
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.EFFORTS; }
});
