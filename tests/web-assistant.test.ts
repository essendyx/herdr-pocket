// Web-Oberfläche: persönlicher Assistent (web/app/assistant.js, assistadmin.js). Server-Attrappe und Hilfen in helpers/web.ts
import { afterEach, test, expect, beforeEach } from "bun:test";
import { join } from "path";
import { boot, calls, eventually, fake, FakeWS, STATE, until, useWebServer, WEB } from "./helpers/web.ts";
// @ts-ignore reines JavaScript
import { createGate } from "../web/assistant/gate.js";

useWebServer();
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const DEFAULTS = { name: "Jarvis", words: ["Computer"], provider: "claude", model: "m1", effort: "low", voice: "a", instructions: "", bargeIn: true, idleSeconds: 60, tools: "none", wake: true, pauseMs: 600, sensitivity: "normal" };
const fixture = () => ({
  devices: [
    { id: "b1", name: "Büro", kind: "browser", blocked: false, settings: { voice: "b" }, follows: null, brightness: 80, lastSeen: 1, version: null, renewing: false, online: true, state: "idle" },
    { id: "e1", name: "Regal", kind: "esp32", blocked: false, settings: {}, follows: null, brightness: 80, lastSeen: Date.now() - 300_000, version: "1", renewing: false, online: true, state: "idle", latest: "1", signal: -60, heap: 90000 },
  ],
  defaults: { ...DEFAULTS }, profile: { owner: "", purpose: "", character: "", about: "", blinds: [], own: [], servers: [{ id: "haus", kind: "other", about: "", read: ["lesen"] }] }, ownFixed: ["app.example"], kinds: { other: "anderer, fragt vor jedem Aufruf" },
  providers: [{ id: "claude", name: "Claude", builtin: true, models: ["m1"], cost: "subscription", destination: "Anthropic", enabled: true, dailyLimit: null, last: null }, { id: "p2", name: "Eigener", builtin: false, baseUrl: "http://x/v1", models: ["x"], cost: "metered", destination: "Anbieter", enabled: true, dailyLimit: 100, usedToday: 3, hasKey: true, last: { at: Date.now() - 90_000, outcome: "error", error: "HTTP 500" } }],
  pairs: [{ number: "123456", kind: "esp32", hardware: "aa:bb:cc:dd:ee:ff", agent: "" }], voices: [{ id: "a", name: "Anna" }, { id: "b", name: "Bert" }], claudeModels: [{ id: "m1", name: "Sonnet", hint: "schnell, empfohlen" }], speech: { stt: "Ohr 1", tts: "Mund 1" }, health: { stt: true, tts: false },
});
let data = fixture(), memories: any[] = [];
beforeEach(() => {
  data = fixture(); calls.length = 0;
  memories = [{ id: 1, text: "Trinkt Kaffee schwarz.", source: "self", at: Date.now(), device: "b1" }, { id: 2, text: "Heißt Alex.", source: "asked", at: Date.now(), device: null }];
  fake.ASST = (m: string, p: string, b: any) => {
    if (p === "/state") return data;
    if (p.startsWith("/stats")) return [{ device: "b1", provider: "claude", model: "m1", answers: 4, medianStartMs: 1500, maxStartMs: 2600, inTime: 3, measured: 4, errors: 1 }];
    if (p === "/memories" && m === "GET") return memories;
    if (m === "DELETE" && p.startsWith("/memories/")) { memories = memories.filter(x => "/memories/" + x.id !== p); return {}; }
    if (p === "/pairs/123456/approve") { if (!b.name) throw new Error("Der Name fehlt oder ist zu lang"); data.pairs = []; return {}; }
    if (p === "/here") return { device: "b9", token: "geheim" };
    if (p.endsWith("/test")) return { ok: true, firstTextMs: 800 };
    return {};
  };
});
const on = (extra: any = {}) => ({ ...(STATE as any), assistant: { url: "https://10.0.0.5:7698" }, ...extra });
async function open(sec = true, pre?: (w: any) => void) {
  (STATE as any).assistant = on().assistant; // auch wenn die Seite den Zustand nachlädt
  const w: any = await boot(pre);
  FakeWS.last!.push({ type: "state", data: on() });
  await tick();
  if (sec) { w.document.querySelector('.tabbar [data-tab="settings"]').click(); await tick(); (await until(() => w.document.querySelector('[data-sset="assistant"]') as any)).click(); await until(() => w.document.querySelector("#asstAdmin .as-tabs button")); }
  return w;
}
afterEach(() => { delete (STATE as any).assistant; });
const close = async (w: any) => { await w.happyDOM.abort(); w.close(); };
const btn = (el: any, text: string) => [...el.querySelectorAll("button")].find((b: any) => b.textContent === text) as any;

test("Ohne Schalter führt der Knopf zum bisherigen Gespräch, mit Schalter kommen Knopf und Einstellungsbereich", async () => {
  const w: any = await boot(), d = w.document;
  const tab = () => d.querySelector('.tabbar [data-tab="assistant"]');
  expect([tab().hidden, tab().textContent]).toEqual([false, "Gespräch"]);
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [] } }); await tick();
  expect(tab().hidden).toBe(true);
  d.querySelector('.tabbar [data-tab="settings"]').click(); await tick();
  await eventually(() => expect(!!d.querySelector('[data-sset="assistant"]')).toBe(false));
  // Einschalten baut die offenen Einstellungen neu auf
  (STATE as any).assistant = on().assistant;
  FakeWS.last!.push({ type: "state", data: on() }); await tick();
  await eventually(() => {
    expect([tab().hidden, tab().textContent]).toEqual([false, "Assistent"]);
    expect(!!d.querySelector('[data-sset="assistant"]')).toBe(true);
  });
  tab().click(); await tick();
  await eventually(() => expect(!!d.querySelector("#p-main .asst-page")).toBe(true));
  delete (STATE as any).assistant;
  FakeWS.last!.push({ type: "state", data: STATE }); await tick();
  await eventually(() => {
    expect(tab().textContent).toBe("Gespräch");
    expect(!!d.querySelector("#p-main .asst-page")).toBe(false);
  });
  await close(w);
});

test("Verwaltung: jede Ansicht, Freigabe per Nummer, Erkennen, Gedächtnis löschen, Name ändern", async () => {
  const w = await open(), d = w.document, root = d.getElementById("asstAdmin");
  w.confirm = () => true;
  expect(root.textContent).toContain("Büro");
  expect(root.querySelector(".as-number").textContent).toBe("123 456");
  const form = root.querySelector("form.as-ask");
  form.querySelector("input").value = "Display Küche";
  form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.p.endsWith("/approve"))!.body).toEqual({ name: "Display Küche" });
    expect(!!root.querySelector(".as-number")).toBe(false);
  });
  btn(root, "Geräte").click(); await tick(60);
  await eventually(() => expect(root.textContent).toContain("https://10.0.0.5:7698"));
  (await until(() => btn(root, "Erkennen"))).click(); await tick(60);
  await eventually(() => expect(calls.some(c => c.m === "POST" && c.p === "/assistant/api/devices/e1/identify")).toBe(true));
  btn(root, "Gedächtnis").click(); await tick(60);
  await eventually(() => {
    expect(root.textContent).toContain("Selbst gemerkt");
    expect(root.textContent).toContain("Von dir gesagt");
  });
  (await until(() => btn(root, "Löschen"))).click(); await tick(60);
  await eventually(() => expect(memories.map(m => m.id)).toEqual([1]));
  btn(root, "Assistent").click(); await tick(60);
  (await until(() => btn(root, "Ändern"))).click();
  const dlg = root.querySelector("dialog"); await until(() => dlg.open);
  dlg.querySelector("input").value = "Alfred";
  dlg.querySelector("form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.m === "PATCH" && c.p === "/assistant/api/defaults")!.body).toEqual({ name: "Alfred", words: ["Computer"] });
    expect(dlg.open).toBe(false);
  });
  await close(w);
});

test("Fremder Text bleibt Text, eine abgelehnte Eingabe zeigt den Grund", async () => {
  data.devices[0].name = "<img src=x onerror=alert(1)>";
  const w = await open(), root = w.document.getElementById("asstAdmin");
  expect(!!root.querySelector("img")).toBe(false);
  expect(root.textContent).toContain("<img src=x");
  root.querySelector("form.as-ask").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await tick(60);
  await eventually(() => expect(root.querySelector("[role=alert]").textContent).toBe("Der Name fehlt oder ist zu lang"));
  await close(w);
});

const NAMES = ["Büro", "Regal", "Jarvis", "Computer", "Claude", "Sonnet", "Eigener", "Anthropic", "app.example", "haus", "https://10.0.0.5:7698", "aa:bb:cc:dd:ee:ff", "ESP32-Display", "online", "HTTP 500", "dBm", "LiteLLM", "Ollama", "OpenAI", "Gemini", "OpenRouter",
  // Monate in Datumsangaben: die Testdaten nutzen das heutige Datum
  "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
test("Englisch: in Verwaltung und Gespräch fehlt keine Übersetzung", async () => {
  fake.LANG = "en";
  const missing = new Set<string>();
  try {
    const w = await open(true, (win: any) => {
      const t = win.I18N.t, made = new Set<string>(), own = JSON.stringify([fixture(), memories]);
      win.I18N.t = (s: string, v: any) => {
        // Fertig Zusammengesetztes läuft ein zweites Mal durch, Namen und Eingaben stehen in den Testdaten
        const known = Object.values(win.I18N_EN_ASSIST || {});
        // Zusammengesetztes: was nach Abzug des Fertigen und der Namen an Wörtern bleibt, ist nicht übersetzt
        const rest = [...made, ...known as string[], ...NAMES].filter(x => x.length > 2).sort((a, b) => b.length - a.length).reduce((r, x) => r.replaceAll(x, ""), String(s));
        if (/[a-zäöüß]{3}/i.test(rest) && !(s in win.I18N_EN) && !known.includes(s) && !own.includes(JSON.stringify(s).slice(1, -1))) missing.add(s);
        const r = t(s, v); if (v || r !== s) made.add(r); return r;
      };
    }), root = w.document.getElementById("asstAdmin");
    w.confirm = () => false;
    for (let i = 0; i < 100 && !root.querySelector(".as-tabs").children.length; i++) await tick();
    expect(root.querySelector(".as-tabs").children.length).toBe(7);
    for (const i of [0, 1, 2, 3, 4, 5, 6]) {
      root.querySelector(".as-tabs").children[i].click(); await tick(150);
      const n = root.querySelectorAll(".as-view button").length;
      for (let k = 0; k < n; k++) {
        const b = root.querySelectorAll(".as-view button")[k]; if (!b || b.disabled) continue;
        b.click(); await tick(5);
        const dlg = root.querySelector("dialog"); if (dlg.open) dlg.close();
      }
    }
    w.document.querySelector('.tabbar [data-tab="assistant"]').click(); await tick(50);
    await close(w);
    // Texte, die nur in seltenen Lagen erscheinen, stehen als Literal im Code
    const src = (await Promise.all(["assistant", "assistadmin"].map(f => Bun.file(join(WEB, "app", f + ".js")).text()))).join("\n").replace(/^\s*\/\/.*$/gm, "");
    for (const m of src.matchAll(/"([^"\n\\]*)"/g)) if (/[äöüß„]|^[A-ZÄÖÜ][a-zäöüß]+ .*[a-z]/.test(m[1]) && !m[1].startsWith("<") && !/^[\s,.]*$/.test(m[1])) { if (!(m[1] in w.I18N_EN_ASSIST) && !(m[1] in w.I18N_EN) && !/^[a-z]+$/.test(m[1])) missing.add(m[1]); }
  } finally { fake.LANG = "de"; }
  if (process.env.FEHLT) await Bun.write(process.env.FEHLT, JSON.stringify([...missing]));
  expect([...missing]).toEqual([]);
}, 20000);

// Gespräch: Mikrofon, Ton und Leitung sind nachgestellt
function device(w: any) {
  const log: any = { sent: [], sockets: [], tracks: [] };
  w.navigator.mediaDevices ||= {};
  Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => { const t = { readyState: "live", stop() { t.readyState = "ended"; } }; log.tracks.push(t); return { getTracks: () => [t], getAudioTracks: () => [t] }; } } });
  w.AudioContext = class { state = "running"; audioWorklet = { addModule: async () => {} }; createMediaStreamSource() { return { connect() {}, disconnect() {} }; } async resume() {} async close() {} };
  w.AudioWorkletNode = class { port: any = {}; constructor() { log.node = this; } };
  w.HerdrApp.asstModules = async () => ({
    Face: class { setState() {} update() {} },
    createGate: (send: any) => ({ push: (x: any) => send("gate " + x), reset() {} }),
    createPlayer: () => ({ flush() {}, begin() {}, end() {}, push() {}, level: () => 0, newConversation() {} }),
    openSocket: async (url: string, o: any) => { const s = { url, o, closed: false, send: (m: any) => log.sent.push(m), close() { s.closed = true; } }; log.sockets.push(s); return s; },
  });
  return log;
}
const welcome = { type: "welcome", device: "b9", state: "idle", wake: true, assistant: "Jarvis", voices: [] };

test("Hier sprechen: ohne Nummer angemeldet, Einstellungen übernommen, Gespräch läuft beim Umschalten weiter", async () => {
  const w = await open(false), d = w.document, log = device(w);
  (await until(() => { const b = d.querySelector('.tabbar [data-tab="assistant"]') as any; return !b.hidden && b; })).click(); await tick(50);
  const page = await until(() => d.querySelector(".asst-page"));
  await until(() => page.querySelector("#asstFrom"));
  page.querySelector("#asstName").value = "Laptop"; page.querySelector("#asstFrom").value = "b1";
  page.querySelector("form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.p === "/assistant/api/here")!.body).toEqual({ name: "Laptop", phone: false, from: "b1" });
    expect(log.sockets[0].url).toEndWith("/assistant/ws");
    expect(log.sent[0]).toMatchObject({ type: "hello", device: "b9", token: "geheim", kind: "browser" });
  });
  const say = (m: any) => log.sockets.at(-1).o.onMessage(m);
  say(welcome);
  expect(page.textContent).toContain("Sag „Jarvis“");
  expect(d.querySelector(".tabbar [data-assistant-name]").textContent).toBe("Jarvis");
  // In Bereitschaft nur über die Schleuse, im Gespräch alles
  log.node.port.onmessage({ data: "a" }); say({ type: "state", state: "listening" }); log.node.port.onmessage({ data: "b" });
  expect(log.sent.slice(1)).toEqual(["gate a", "b"]);
  say({ type: "heard", text: "Wie spät ist es?" }); say({ type: "sentence", index: 0, text: "Halb <b>drei</b>." }); say({ type: "sentence", index: 1, text: "Gern." });
  expect([...page.querySelectorAll(".asst-log p")].map((p: any) => p.textContent)).toEqual(["Wie spät ist es?", "Halb <b>drei</b>. Gern."]);
  d.querySelector('.tabbar [data-tab="agents"]').click(); await tick();
  await eventually(() => expect(log.sockets[0].closed).toBe(false));
  (await until(() => { const b = d.querySelector('.tabbar [data-tab="assistant"]') as any; return !b.hidden && b; })).click(); await tick();
  await eventually(() => expect(d.querySelector(".asst-page") === page).toBe(true));
  btn(page, "Ausschalten").click();
  expect(log.sockets[0].closed).toBe(true);
  expect(log.tracks[0].readyState).toBe("ended");
  await close(w);
}, 20_000);

test("Neue Sitzung: Nachrichten der vorigen Sitzung sind gedimmt und stehen über einer Trennlinie mit Zeitpunkt", async () => {
  const w = await open(false, (x: any) => x.localStorage.setItem("herdr-assistant", '{"device":"b9","token":"geheim"}')), d = w.document, log = device(w);
  await until(() => w.HerdrApp.S && w.HerdrApp.S.assistant);
  d.querySelector('.tabbar [data-tab="assistant"]').click(); await tick();
  const page = await until(() => d.querySelector(".asst-page"));
  btn(page, "Einschalten").click(); await tick(60);
  await eventually(() => expect(log.sockets.length).toBe(1));
  log.sockets[0].o.onMessage(welcome);
  log.sockets[0].o.onMessage({ type: "heard", text: "Wie spät ist es?" });
  log.sockets[0].o.onMessage({ type: "sentence", index: 0, text: "Halb drei." });
  expect(page.querySelector(".asst-sep")).toBeNull();
  btn(page, "Ausschalten").click(); await tick();
  btn(page, "Einschalten").click(); await tick(60);
  await eventually(() => expect(log.sockets.length).toBe(2));
  log.sockets[1].o.onMessage(welcome);
  log.sockets[1].o.onMessage({ type: "heard", text: "Hallo, wer bist du?" });
  const kids = [...page.querySelector(".asst-log").children];
  expect(kids.map((k: any) => k.className)).toEqual(["user old", "claude old", "asst-sep", "user"]);
  expect(kids[2].textContent).toContain("Neue Sitzung, ");
  expect(kids[2].textContent).toContain("Der Assistent kennt die Nachrichten darüber nicht.");
  await close(w);
}, 20_000);

test("Knopf „Über alle Agents sprechen“ beim Assistenten beginnt das Gespräch darüber, ohne Assistent kommt das bisherige", async () => {
  const w = await open(false, (x: any) => x.localStorage.setItem("herdr-assistant", '{"device":"b9","token":"t"}')), d = w.document, log = device(w);
  const old: any[] = []; w.HerdrTalk.openAll = (a: any) => old.push(a);
  await until(() => w.HerdrApp.S && w.HerdrApp.S.assistant);
  const go = async () => { d.querySelector('.tabbar [data-tab="assistant"]').click(); await tick(); btn(d.querySelector(".asst-page"), "Über alle Agents sprechen").click(); await tick(); };
  await go(); await until(() => log.sockets[0]?.o);
  const starts = () => log.sent.filter((m: any) => m.type === "start");
  expect(starts()).toEqual([]);
  log.sockets[0].o.onMessage(welcome);
  expect(starts()).toEqual([{ type: "start", topic: "agents" }]);
  expect(d.querySelector(".asst-page").isConnected).toBe(true);
  // Läuft er schon, geht es sofort los
  d.querySelector('.tabbar [data-tab="agents"]').click(); await tick();
  await go();
  expect(starts().length).toBe(2);
  expect([old.length, log.sockets.length]).toEqual([0, 1]);
  // Schalter aus: das bisherige Gespräch
  FakeWS.last!.push({ type: "state", data: on({ assistant: null }) }); await tick();
  d.querySelector('.tabbar [data-tab="agents"]').click(); await tick();
  d.querySelector('.tabbar [data-tab="assistant"]').click(); await tick();
  expect(old.length).toBe(1);
  await close(w);
}, 20_000);

test("Gespräch über die Agents auf einem neuen Gerät: erst verbinden, dann beginnt das Gespräch über die Agents", async () => {
  const w = await open(false), d = w.document, log = device(w);
  await until(() => w.HerdrApp.S && w.HerdrApp.S.assistant);
  d.querySelector('.tabbar [data-tab="assistant"]').click(); await tick(50);
  const page = await until(() => d.querySelector(".asst-page"));
  btn(page, "Über alle Agents sprechen").click(); await tick();
  await until(() => page.querySelector("#asstFrom"));
  expect(page.textContent).toContain("Verbinde zuerst dieses Gerät");
  page.querySelector("form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await tick(60);
  await until(() => log.sockets[0]?.o);
  log.sockets[0].o.onMessage(welcome);
  expect(log.sent.filter((m: any) => m.type === "start")).toEqual([{ type: "start", topic: "agents" }]);
  await close(w);
}, 20_000);

test("Zurück vom gesperrten Bildschirm: neues Mikrofon und neue Verbindung; nicht mehr freigegeben: neu verbinden anbieten", async () => {
  const w = await open(false, (x: any) => x.localStorage.setItem("herdr-assistant", '{"device":"b9","token":"t"}')), d = w.document, log = device(w);
  (await until(() => { const b = d.querySelector('.tabbar [data-tab="assistant"]') as any; return !b.hidden && b; })).click(); await tick();
  const page = await until(() => d.querySelector(".asst-page"));
  expect(page.querySelector("form").hidden).toBe(true);
  btn(page, "Einschalten").click(); await tick(60);
  await until(() => log.sockets[0]?.o && log.node);
  log.sockets[0].o.onMessage(welcome);
  log.tracks[0].readyState = "ended"; log.sockets[0].o.onLost();
  d.dispatchEvent(new w.Event("visibilitychange")); await tick(40);
  await eventually(() => expect([log.tracks.length, log.sockets.length]).toEqual([2, 2]));
  log.sockets[1].o.onMessage({ type: "denied", reason: "code" }); await tick(40);
  await eventually(() => {
    expect(w.localStorage.getItem("herdr-assistant")).toBeNull();
    expect(page.querySelector("form").hidden).toBe(false);
    expect(page.textContent).toContain("nicht mehr freigegeben");
  });
  await close(w);
});

test("Ohne https: erklärt, warum das Mikrofon fehlt", async () => {
  const w = await open(false), d = w.document;
  Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: undefined });
  (await until(() => { const b = d.querySelector('.tabbar [data-tab="assistant"]') as any; return !b.hidden && b; })).click(); await tick(50);
  await eventually(() => expect(d.querySelector(".asst-page form").textContent).toContain("nur über https"));
  await close(w);
});

test("Schleuse in Bereitschaft: Stille bleibt hier, Sprache geht samt Vorlauf und Nachlauf hinaus", () => {
  const out: ArrayBuffer[] = [], g = createGate((c: ArrayBuffer) => out.push(c));
  const part = (amp: number) => new Int16Array(320).fill(amp * 32767).buffer;
  for (let i = 0; i < 500; i++) g.push(part(0.001));
  expect(out.length).toBe(0);
  for (let i = 0; i < 10; i++) g.push(part(0.007)); // empfindlichste Stufe des Dienstes
  expect(out.length).toBe(35);
  for (let i = 0; i < 500; i++) g.push(part(0));
  // Der Dienst wartet höchstens 2 s auf das Satzende
  expect(out.length - 35).toBeGreaterThan(100);
  expect(out.length).toBeLessThan(200);
});

test("Gesicht und Ausschalter bleiben oben, der Verlauf scrollt darunter; beim Öffnen ganz unten", async () => {
  const w = await open(false, (x: any) => x.localStorage.setItem("herdr-assistant", '{"device":"b9","token":"t"}'));
  const d = w.document;
  const tabBtn = () => d.querySelector('.tabbar [data-tab="assistant"]') as any;
  (await until(() => { const b = tabBtn(); return !b.hidden && b; })).click(); await tick();
  const page = await until(() => d.querySelector(".asst-page")) as any;
  const head = page.querySelector(".asst-head"), scroll = page.querySelector(".asst-scroll");
  expect(head.querySelector('[data-el="power"]')).not.toBeNull();
  expect(head.querySelector(".asst-screen")).not.toBeNull();
  expect(scroll.contains(page.querySelector('[data-el="power"]'))).toBe(false);
  expect(scroll.contains(page.querySelector(".asst-screen"))).toBe(false);
  expect(scroll.querySelector(".asst-log")).not.toBeNull();
  // Verlauf, der länger ist als der Bereich
  for (let i = 0; i < 30; i++) { const p = d.createElement("p"); p.textContent = "Zeile " + i; page.querySelector(".asst-log").append(p); }
  Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
  Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 300 });
  // Wegnavigieren und wieder öffnen: wieder ganz unten
  d.querySelector('.tabbar [data-tab="agents"]').click(); await tick();
  scroll.scrollTop = 0;
  tabBtn().click(); await tick();
  await eventually(() => expect(scroll.scrollTop).toBe(700));
  await close(w);
});

test("Gespräch läuft, Agent offen: kleines Pop-up mit Stand, ein Klick führt zurück zum Assistenten", async () => {
  const w = await open(false, (x: any) => x.localStorage.setItem("herdr-assistant", '{"device":"b9","token":"t"}')), d = w.document, log = device(w);
  const tabBtn = () => d.querySelector('.tabbar [data-tab="assistant"]') as any;
  const mini = () => d.querySelector(".asst-mini") as any;
  (await until(() => { const b = tabBtn(); return !b.hidden && b; })).click(); await tick();
  const page = await until(() => d.querySelector(".asst-page")) as any;
  expect(mini() === null || mini().hidden).toBe(true);
  btn(page, "Einschalten").click(); await tick(60);
  await until(() => log.sockets[0]?.o && log.node);
  log.sockets[0].o.onMessage(welcome);
  // Anderer Tab, aber noch kein Agent offen: kein Pop-up
  d.querySelector('.tabbar [data-tab="agents"]').click(); await tick();
  expect(mini() === null || mini().hidden).toBe(true);
  // Agent öffnen
  const st = w.HerdrApp.state;
  st.agent = (STATE as any).agents[0].id; w.HerdrApp.renderAll(); await tick();
  await eventually(() => {
    expect(mini().hidden).toBe(false);
    expect(mini().textContent).toContain("Jarvis");
    expect(mini().textContent).toContain("Bereit");
  });
  // Der Stand folgt dem Gespräch
  log.sockets[0].o.onMessage({ type: "state", state: "listening" }); await tick();
  expect(mini().textContent).toContain("Hört zu");
  // Klick führt zurück zum Assistenten, das Pop-up verschwindet
  mini().click(); await tick();
  expect(st.tab).toBe("assistant");
  expect(mini().hidden).toBe(true);
  expect(!!d.querySelector("#p-main .asst-page")).toBe(true);
  btn(page, "Ausschalten").click();
  expect(log.sockets[0].closed).toBe(true);
  await close(w);
}, 20_000);
