// Web-Oberfläche: App-Hülle: Service Worker, Login, Kurzbefehle, App-Symbol, Schriften. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import { join } from "path";
import { boot, calls, fake, FakeWS, loadSw, STATE, tick, useWebServer, WEB } from "./helpers/web.ts";

useWebServer();

test("iPhone-App vom Home-Bildschirm: Agent öffnen ändert die Adresse nicht (iOS würde sonst die Mikrofon-Erlaubnis zurücknehmen)", async () => {
  const w = await boot(w => {
    Object.defineProperty(w.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", configurable: true });
    Object.defineProperty(w.navigator, "standalone", { value: true, configurable: true });
  });
  const d = w.document;
  const before = w.location.href;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(w.location.href).toBe(before);
  await w.happyDOM.abort(); w.close();
});

test("Im normalen Browser steht der offene Agent weiter in der Adresse", async () => {
  const w = await boot();
  (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(w.location.hash).toBe("#agent-w1-p2");
  await w.happyDOM.abort(); w.close();
});



test("Name der App: vom Server oben links und im Titel, in den Einstellungen änderbar", async () => {
  const w = await boot(); const d = w.document;
  await new Promise(r => setTimeout(r, 100));
  expect(d.getElementById("appName")!.textContent).toBe("Werkbank");
  expect(d.title).toBe("Werkbank");
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  const inp = d.getElementById("sName") as any;
  expect(inp.value).toBe("Werkbank");
  inp.value = "  Meine Agents ";
  calls.length = 0;
  (d.querySelector("[data-name-save]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")?.body.name).toBe("  Meine Agents ");
  expect(d.getElementById("appName")!.textContent).toBe("Meine Agents");
  expect(w.localStorage.getItem("herdr-name")).toBe("Meine Agents");
  await w.happyDOM.abort(); w.close();
});

test("Service Worker: ohne Server eine kleine Offline-Seite, API und Vorschau bleiben unberührt", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  const h: Record<string, any> = {};
  const self: any = { addEventListener: (t: string, f: any) => { h[t] = f; }, navigator: { language: "de-DE" }, skipWaiting() {}, clients: { claim() {} } };
  const fetchFail = () => Promise.reject(new TypeError("offline"));
  new Function("self", "fetch", "Response", "URL", src)(self, fetchFail, Response, URL);
  const run = (url: string, mode = "navigate", method = "GET") => {
    let got: any = null;
    h.fetch({ request: { url, mode, method }, respondWith: (p: any) => { got = p; } });
    return got;
  };
  const r = await run("https://x.test/");
  expect(r.status).toBe(503);
  const html = await r.text();
  expect(html).toContain("Keine Verbindung");
  expect(html).toContain("location.reload()");
  expect(run("https://x.test/api/state")).toBeNull();
  expect(run("https://x.test/preview/3000/")).toBeNull();
  expect(run("https://x.test/app.js", "no-cors")).toBeNull();
  expect(run("https://x.test/", "navigate", "POST")).toBeNull();
});

test("Login: zweimal Enter schickt nur einen Versuch", async () => {
  const w = new Window({ url: "http://127.0.0.1/login", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
  const html = (await Bun.file(join(WEB, "login.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
  w.document.write(html);
  w.localStorage.setItem("herdr-lang", "de");
  let n = 0, release: any = null;
  (w as any).fetch = (p: string) => {
    if (p === "/api/auth/login") { n++; return new Promise(r => { release = () => r({ ok: false, status: 401, json: async () => ({ error: "Falsches Passwort" }) }); }); }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };
  for (const f of ["lang-en.js", "i18n.js", "login.js"]) (w as any).eval(await Bun.file(join(WEB, f)).text());
  const d = w.document;
  (d.getElementById("pw") as any).value = "x";
  const form = d.getElementById("pwForm")!;
  form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(10);
  expect(n).toBe(1);
  expect((d.querySelector("#pwForm button") as any).disabled).toBe(true);
  release();
  await tick(10);
  expect(d.getElementById("err")!.textContent).toBe("Falsches Passwort");
  expect((d.querySelector("#pwForm button") as any).disabled).toBe(false);
  form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(10);
  expect(n).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("Schriften liegen bei der App: jede Datei aus app.css existiert, keine Anfrage an Google", async () => {
  const css = await Bun.file(join(WEB, "app.css")).text();
  const urls = [...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map(m => m[1]);
  expect(urls.length).toBe(12);
  for (const u of urls) expect(await Bun.file(join(WEB, u)).exists()).toBe(true);
  expect(/font-display: swap/.test(css)).toBe(true);
  expect(await Bun.file(join(WEB, "fonts/OFL.txt")).exists()).toBe(true);
  for (const page of ["index.html", "login.html"]) expect(await Bun.file(join(WEB, page)).text()).not.toMatch(/googleapis|gstatic/);
});

test("Service Worker: Push mit wartenden Agents setzt den Zähler am App-Symbol, ohne API nichts", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  const s = loadSw(src, "de-DE", () => Promise.resolve({ ok: true }));
  const badge: any[] = [];
  s.self.navigator.setAppBadge = async (n?: number) => { badge.push(n); };
  s.self.navigator.clearAppBadge = async () => { badge.push("clear"); };
  await s.push({ title: "x wartet auf dich", body: "", pane: "w1:p1", status: "blocked", waiting: 2 });
  await s.push({ title: "x ist fertig", body: "", pane: "w1:p1", status: "done", waiting: 0 });
  // Älterer Server ohne Zahl: bei wartend wenigstens ein Punkt
  await s.push({ title: "x wartet auf dich", body: "", pane: "w1:p1", status: "blocked" });
  // Mitteilung ohne Status (Auftrag fertig): Zähler bleibt
  await s.push({ title: "Auftrag fertig", body: "", pane: "" });
  expect(badge).toEqual([2, "clear", undefined]);
  expect(s.shown.length).toBe(4);
  // Ohne Badging-API: Mitteilung kommt trotzdem
  const t = loadSw(src, "de-DE", () => Promise.resolve({ ok: true }));
  await t.push({ title: "x", body: "", pane: "w1:p1", status: "blocked", waiting: 1 });
  expect(t.shown.length).toBe(1);
});

test("Zähler am App-Symbol: Anzahl wartender Agents bei jedem Zustand, null räumt ihn weg", async () => {
  const badge: any[] = [];
  const w = await boot(w => { (w as any).navigator.setAppBadge = async (n: number) => { badge.push(n); }; (w as any).navigator.clearAppBadge = async () => { badge.push("clear"); }; });
  expect(badge[badge.length - 1]).toBe(1);
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, status: "blocked" })) } });
  await tick(20);
  expect(badge[badge.length - 1]).toBe(2);
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, status: "done" })) } });
  await tick(20);
  expect(badge[badge.length - 1]).toBe("clear");
  await w.happyDOM.abort(); w.close();
});

test("App-Kurzbefehle: Manifest nennt Wartende Agents und Neuer Agent mit Icon", async () => {
  const m = JSON.parse(await Bun.file(join(WEB, "manifest.webmanifest")).text());
  expect(m.shortcuts.map((x: any) => x.url)).toEqual(["/#waiting", "/#new"]);
  expect(m.shortcuts.map((x: any) => x.name)).toEqual(["Waiting agents", "New agent"]);
  for (const x of m.shortcuts) expect(x.icons[0].src).toBe("/icon-192.png");
});

test("App-Kurzbefehl #waiting filtert die Liste auf wartend, #new öffnet Neuer Agent", async () => {
  let w = await boot(undefined, "/#waiting");
  await tick(250);
  let d = w.document;
  expect(d.querySelector('[data-filter="blocked"]')!.getAttribute("aria-pressed")).toBe("true");
  expect([...d.querySelectorAll("#listBody .card")].length).toBe(1);
  expect(w.location.hash).toBe("");
  // App war schon offen: Kurzbefehl ändert nur den Hash
  w.location.hash = "#new";
  await tick(250);
  expect(d.querySelector('#sheetHost [aria-label="Neuer Agent"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
  w = await boot(undefined, "/#new");
  await tick(250);
  d = w.document;
  expect(d.querySelector('#sheetHost [aria-label="Neuer Agent"]')).not.toBeNull();
  expect(w.location.hash).toBe("");
  await w.happyDOM.abort(); w.close();
});

test("Service Worker: Freigabe mit Erlauben und Ablehnen direkt aus der Mitteilung", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  const ok = () => Promise.resolve({ ok: true, status: 200 });
  // Freigabefrage: Knöpfe in der Sprache des Geräts, Hash im data
  let s = loadSw(src, "de-DE", ok);
  await s.push({ title: "idlegame wartet auf dich", body: "rm -rf build", pane: "w1:p1", hash: "abc123", actions: true });
  expect(s.shown[0].actions).toEqual([{ action: "approve", title: "Erlauben" }, { action: "deny", title: "Ablehnen" }]);
  expect(s.shown[0].data).toEqual({ pane: "w1:p1", hash: "abc123" });
  expect(s.shown[0].body).toBe("rm -rf build");
  // Ohne actions keine Knöpfe
  await s.push({ title: "x ist fertig", body: "", pane: "w1:p2" });
  expect(s.shown[1].actions).toBeUndefined();
  // Erlauben: answer mit Option 1, kurze Bestätigung, App nicht öffnen
  expect(await s.click({ pane: "w1:p1", hash: "abc123" }, "approve")).toBe(true);
  expect(s.fetched[0].url).toBe("/api/agents/w1%3Ap1/answer");
  expect(s.fetched[0].method).toBe("POST");
  expect(s.fetched[0].credentials).toBe("same-origin");
  expect(s.fetched[0].headers).toEqual({ "content-type": "application/json", "X-Herdr-App": "1" });
  expect(s.fetched[0].body).toEqual({ hash: "abc123", option: 1 });
  expect(s.shown[2].title).toBe("Erlaubt");
  expect(s.opened.length).toBe(0);
  // Ablehnen: Option esc
  await s.click({ pane: "w1:p1", hash: "abc123" }, "deny");
  expect(s.fetched[1].body).toEqual({ hash: "abc123", option: "esc" });
  expect(s.shown[3].title).toBe("Abgelehnt");
  // Ohne action: App öffnen wie bisher, kein answer
  await s.click({ pane: "w1:p1", hash: "abc123" });
  expect(s.fetched.length).toBe(2);
  expect(s.opened).toEqual(["/#agent-w1-p1"]);
  // Fehler (Server lehnt ab oder offline): Hinweis und App öffnen
  s = loadSw(src, "de-DE", () => Promise.resolve({ ok: false, status: 409 }));
  await s.click({ pane: "w1:p1", hash: "abc123" }, "approve");
  expect(s.shown[0].title).toBe("Ging nicht, bitte in der App antworten");
  expect(s.opened).toEqual(["/#agent-w1-p1"]);
  s = loadSw(src, "de-DE", () => Promise.reject(new TypeError("offline")));
  await s.click({ pane: "w1:p1", hash: "abc123" }, "deny");
  expect(s.shown[0].title).toBe("Ging nicht, bitte in der App antworten");
  // Englisch
  s = loadSw(src, "en-US", ok);
  await s.push({ title: "t", body: "b", pane: "w1:p1", hash: "h", actions: true });
  expect(s.shown[0].actions).toEqual([{ action: "approve", title: "Allow" }, { action: "deny", title: "Deny" }]);
  await s.click({ pane: "w1:p1", hash: "h" }, "approve");
  expect(s.shown[1].title).toBe("Allowed");
});

test("Service Worker: nach Erlauben oder Ablehnen aus der Mitteilung sinkt der Zähler am App-Symbol", async () => {
  const src = await Bun.file(join(WEB, "sw.js")).text();
  let okNow = true;
  const s = loadSw(src, "de-DE", () => Promise.resolve({ ok: okNow, status: okNow ? 200 : 409 }));
  const badge: any[] = [];
  s.self.navigator.setAppBadge = async (n?: number) => { badge.push(n); };
  s.self.navigator.clearAppBadge = async () => { badge.push("clear"); };
  await s.push({ title: "a wartet", body: "x", pane: "w1:p1", hash: "h1", actions: true, status: "blocked", waiting: 2 });
  await s.click({ pane: "w1:p1", hash: "h1" }, "approve");
  expect(badge).toEqual([2, 1]);
  // Fehlgeschlagen: Zähler bleibt
  okNow = false;
  await s.click({ pane: "w1:p2", hash: "h2" }, "deny");
  expect(badge).toEqual([2, 1]);
  okNow = true;
  await s.click({ pane: "w1:p2", hash: "h2" }, "deny");
  expect(badge).toEqual([2, 1, "clear"]);
  // Bei 0 nicht weiter nach unten
  await s.click({ pane: "w1:p2", hash: "h3" }, "deny");
  expect(badge).toEqual([2, 1, "clear"]);
  // Älterer Server ohne Zahl: Wert unbekannt, nichts anfassen
  await s.push({ title: "b wartet", body: "", pane: "w1:p3", hash: "h4", actions: true, status: "blocked" });
  await s.click({ pane: "w1:p3", hash: "h4" }, "approve");
  expect(badge).toEqual([2, 1, "clear", undefined]);
});

test("Login: bei Sperre (429) nach dem Passwort das Code-Feld, das Passwort und Code zusammen schickt", async () => {
  const w = new Window({ url: "http://127.0.0.1/login", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
  const html = (await Bun.file(join(WEB, "login.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
  w.document.write(html);
  w.localStorage.setItem("herdr-lang", "de");
  const bodies: any[] = [];
  (w as any).fetch = (p: string, o: any) => {
    if (p === "/api/auth/login") {
      const b = JSON.parse(o.body); bodies.push(b);
      if (!b.code) return Promise.resolve({ ok: false, status: 429, json: async () => ({ error: "Zu viele Fehlversuche, bitte in 15 Minuten noch einmal (mit Passkey oder Passwort und Code aus der Authenticator-App geht es sofort)", totp: true }) });
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };
  (w as any).location.replace = () => {};
  for (const f of ["lang-en.js", "i18n.js", "login.js"]) (w as any).eval(await Bun.file(join(WEB, f)).text());
  const d = w.document;
  (d.getElementById("pw") as any).value = "mein passwort 1";
  d.getElementById("pwForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("codeForm") as any).hidden).toBe(false);
  expect(d.getElementById("err")!.textContent).toContain("Authenticator");
  (d.getElementById("code") as any).value = "123456";
  d.getElementById("codeForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect(bodies[1]).toEqual({ password: "mein passwort 1", code: "123456" });
  await w.happyDOM.abort(); w.close();
});

test("Login bei Sperre: ohne TOTP kein Code-Feld; Passwort oder Code falsch führt zurück zur Passworteingabe", async () => {
  const mk = async (resp: (b: any) => any) => {
    const w = new Window({ url: "http://127.0.0.1/login", settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
    const html = (await Bun.file(join(WEB, "login.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
    w.document.write(html);
    w.localStorage.setItem("herdr-lang", "de");
    (w as any).fetch = (p: string, o: any) => p === "/api/auth/login" ? Promise.resolve(resp(JSON.parse(o.body))) : Promise.resolve({ ok: true, json: async () => ({}) });
    (w as any).location.replace = () => {};
    for (const f of ["lang-en.js", "i18n.js", "login.js"]) (w as any).eval(await Bun.file(join(WEB, f)).text());
    return w;
  };
  const r = (status: number, j: any) => ({ ok: status < 300, status, json: async () => j });
  // Ohne TOTP: Meldung, Passwortformular bleibt
  let w = await mk(() => r(429, { error: "Zu viele Fehlversuche, bitte in 15 Minuten noch einmal", totp: false }));
  let d = w.document;
  (d.getElementById("pw") as any).value = "pw 1234567";
  d.getElementById("pwForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("codeForm") as any).hidden).toBe(true);
  expect((d.getElementById("pwForm") as any).hidden).toBe(false);
  await w.happyDOM.abort(); w.close();
  // Mit TOTP: Code-Feld, falsche Kombination führt zurück, Passwort neu eintippen
  w = await mk(b => b.code ? r(401, { error: "Passwort oder Code stimmt nicht" }) : r(429, { error: "Zu viele Fehlversuche", totp: true }));
  d = w.document;
  (d.getElementById("pw") as any).value = "vertippt 123";
  d.getElementById("pwForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("codeForm") as any).hidden).toBe(false);
  (d.getElementById("code") as any).value = "123456";
  d.getElementById("codeForm")!.dispatchEvent(new w.Event("submit", { cancelable: true }));
  await tick(20);
  expect((d.getElementById("pwForm") as any).hidden).toBe(false);
  expect((d.getElementById("codeForm") as any).hidden).toBe(true);
  expect(d.getElementById("err")!.textContent).toBe("Passwort oder Code stimmt nicht");
  await w.happyDOM.abort(); w.close();
});

test("App-Icons: die Seite zeichnet sie, wenn keine passenden gespeichert sind, und schickt sie dem Server", async () => {
  // Gespeicherte Icons passen: nichts zeichnen, nichts schicken
  let w = await boot();
  await new Promise(r => setTimeout(r, 150));
  expect(calls.some(c => c.p === "/api/app-icon" && c.m === "GET")).toBe(true);
  expect(calls.some(c => c.p === "/api/app-icon" && c.m === "POST")).toBe(false);
  await w.happyDOM.abort(); w.close();
  // Keine passenden Icons: zeichnen (Canvas hier nachgebildet) und schicken
  fake.ICON = { letter: "M", v: "" };
  try {
    calls.length = 0;
    w = await boot();
    const drawn: any[] = [];
    (w as any).HTMLCanvasElement.prototype.getContext = function () {
      const c = this; return { fillRect() {}, fillText(t: string) { drawn.push({ t, size: c.width }); }, set fillStyle(_v: any) {}, set font(_v: any) {}, set textAlign(_v: any) {}, set textBaseline(_v: any) {} };
    };
    (w as any).HTMLCanvasElement.prototype.toDataURL = function () { return "data:image/png;base64,UE5H" + this.width; };
    // Name speichern löst den Abgleich erneut aus
    (w.document.querySelector('[data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    (w.document.getElementById("sName") as any).value = "Meine Agents";
    (w.document.querySelector("[data-name-save]") as any).click();
    for (let i = 0; i < 50 && !calls.some(c => c.p === "/api/app-icon" && c.m === "POST"); i++) await new Promise(r => setTimeout(r, 20));
    const post = calls.find(c => c.p === "/api/app-icon" && c.m === "POST");
    expect(post?.body).toEqual({ letter: "M", png192: "UE5H192", png512: "UE5H512" });
    expect(drawn).toEqual([{ t: "M", size: 192 }, { t: "M", size: 512 }]);
    await w.happyDOM.abort(); w.close();
  } finally { fake.ICON = { letter: "W", v: "vorhanden" }; }
});

// Am Handy zoomt die App nicht: Viewport fest, Safari-Gesten (Pinch) gesperrt; App und Anmeldeseite
test("Kein Zoom am Handy: Viewport fest und Pinch-Geste von Safari gesperrt", async () => {
  const { readFileSync } = await import("fs");
  for (const f of ["web/index.html", "web/login.html"]) {
    const vp = /<meta name="viewport" content="([^"]+)"/.exec(readFileSync(f, "utf8"))![1];
    expect(vp).toContain("maximum-scale=1");
    expect(vp).toContain("user-scalable=no");
  }
  expect(readFileSync("web/login.js", "utf8")).toContain("gesturestart");
  const w = await boot();
  for (const type of ["gesturestart", "gesturechange"]) {
    const e = new w.Event(type, { cancelable: true, bubbles: true });
    w.document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  }
  await w.happyDOM.abort(); w.close();
});
