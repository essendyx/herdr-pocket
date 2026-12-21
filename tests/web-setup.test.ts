// Web-Oberfläche: Einrichtungsassistent. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, keyDown, setupReset, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Einrichtungsassistent beim ersten Besuch: Claude mit Code, Codex mit Einmalcode, GitHub schon angemeldet, fertig", async () => {
  setupReset(true);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    expect(wiz()).not.toBeNull();
    expect(wiz().getAttribute("role")).toBe("dialog");
    expect(wiz().textContent).toContain("Willkommen");
    // Schrittleiste: Willkommen, drei Konten, Abschluss; Übersicht nennt den Stand
    expect(wiz().querySelectorAll("[data-step-item]").length).toBe(5);
    expect(wiz().textContent).toContain("alexdev");
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    await eventually(() => expect(wiz().querySelector("h2")!.textContent).toContain("Claude"));

    // Claude: Anmeldung starten, Seite öffnen, Code einfügen
    calls.length = 0;
    fake.SETUP.next.claude = { state: "waiting", url: "https://claude.ai/oauth/authorize?x=1" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    await eventually(() => expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/login/claude")).toBe(true));
    const open = wiz().querySelector("a[data-login-open]") as any;
    expect(open.getAttribute("href")).toBe("https://claude.ai/oauth/authorize?x=1");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toContain("noopener");
    const inp = wiz().querySelector("input[data-login-code]") as any;
    inp.value = "abc#def";
    (wiz().querySelector("[data-login-submit]") as any).click();
    await tick();
    await eventually(() => {
      expect(calls.find(c => c.p === "/api/setup/login/claude/code")!.body).toEqual({ code: "abc#def" });
      expect(wiz().textContent).toContain("Code wird geprüft");
    });
    fake.SETUP.next.claude = { state: "done", account: "alex@example.com" };
    fake.SETUP.accounts[0] = { provider: "claude", installed: true, loggedIn: true, account: "alex@example.com" };
    await tick(120);
    await eventually(() => {
      expect(wiz().textContent).toContain("Angemeldet als");
      expect(wiz().textContent).toContain("alex@example.com");
    });
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();

    // Codex: Einmalcode groß, Seite öffnen; dann überspringen
    expect(wiz().querySelector("h2")!.textContent).toContain("Codex");
    fake.SETUP.next.codex = { state: "waiting", url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    await eventually(() => {
      expect(wiz().querySelector("[data-login-codebox]")!.textContent).toContain("HPIL-UOYJZ");
      expect(wiz().querySelector("a[data-login-open]")!.getAttribute("href")).toBe("https://auth.openai.com/codex/device");
      expect(wiz().textContent).toContain("Warte auf deine Bestätigung");
    });
    calls.length = 0;
    (wiz().querySelector("[data-setup-skip]") as any).click();
    await tick();
    // Überspringen bricht die laufende Anmeldung ab
    expect(calls.some(c => c.m === "DELETE" && c.p === "/api/setup/login/codex")).toBe(true);

    // GitHub ist schon angemeldet: kein Start-Knopf, direkt weiter
    expect(wiz().querySelector("h2")!.textContent).toContain("GitHub");
    expect(wiz().querySelector("[data-login-start]")).toBeNull();
    expect(wiz().textContent).toContain("alexdev");
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();

    // Abschluss: Übersicht, dann zur App; der Server merkt sich „fertig“
    expect(wiz().textContent).toContain("Einrichtung abgeschlossen");
    expect(wiz().textContent).toContain("Übersprungen");
    calls.length = 0;
    (wiz().querySelector("[data-setup-finish]") as any).click();
    await tick();
    await eventually(() => {
      expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/done")).toBe(true);
      expect(wiz()).toBeNull();
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einrichtungsassistent: Fehler mit Meldung und neuem Versuch; Später schließt und merkt sich das", async () => {
  setupReset(true);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    fake.SETUP.next.claude = { state: "failed", error: "OAuth error: Invalid code" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    expect(wiz().querySelector("[role=alert]")!.textContent).toContain("OAuth error: Invalid code");
    calls.length = 0;
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick();
    await eventually(() => expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/login/claude")).toBe(true));
    calls.length = 0;
    (wiz().querySelector("[data-setup-later]") as any).click();
    await tick();
    await eventually(() => {
      expect(calls.some(c => c.p === "/api/setup/done")).toBe(true);
      expect(calls.some(c => c.m === "DELETE" && c.p === "/api/setup/login/claude")).toBe(true);
      expect(wiz()).toBeNull();
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einrichtungsassistent erscheint nicht, wenn alles eingerichtet ist; in den Einstellungen wieder zu öffnen", async () => {
  setupReset(false);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    await eventually(() => expect(d.querySelector(".setupwiz")).toBeNull());
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(200);
    const btn = d.querySelector("[data-setup-open]") as any;
    expect(btn).not.toBeNull();
    btn.click();
    await tick(100);
    await eventually(() => expect(d.querySelector(".setupwiz")).not.toBeNull());
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einrichtungsassistent: Browser für die Agents einrichten, Fortschritt, dann im Browser anmelden", async () => {
  setupReset(true);
  fake.SETUP.browser = { docker: true, available: true, reason: null, on: false, running: false, job: null, ctl: true };
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    // Willkommen, drei Konten, Browser, Abschluss
    expect(wiz().querySelectorAll("[data-step-item]").length).toBe(6);
    expect(wiz().textContent).toContain("Optional");
    (wiz().querySelector("[data-setup-next]") as any).click(); await tick();
    (wiz().querySelector("[data-setup-skip]") as any).click(); await tick();
    (wiz().querySelector("[data-setup-skip]") as any).click(); await tick();
    (wiz().querySelector("[data-setup-next]") as any).click(); await tick();
    expect(wiz().querySelector("h2")!.textContent).toContain("Browser für die Agents");
    expect(wiz().querySelector("[data-setup-skip]")).not.toBeNull();
    calls.length = 0;
    (wiz().querySelector("[data-browser-on]") as any).click();
    await tick();
    await eventually(() => {
      expect(calls.find(c => c.m === "POST" && c.p === "/api/browser/power")!.body).toEqual({ on: true });
      expect(wiz().textContent).toContain("Chrome wird heruntergeladen");
    });
    // Während des Downloads darf man weitergehen
    expect(wiz().querySelector("[data-setup-next]")).not.toBeNull();
    fake.SETUP.next.browser = { job: { on: true, phase: "pull", percent: 42, error: null } };
    await tick(120);
    expect(wiz().querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("42");
    fake.SETUP.next.browser = { on: true, running: true, job: { on: true, phase: "done", percent: null, error: null } };
    await tick(120);
    await eventually(() => {
      expect(wiz().textContent).toContain("Der Browser läuft");
      expect(wiz().querySelector("[data-setup-browser]")).not.toBeNull();
    });
    (wiz().querySelector("[data-setup-next]") as any).click(); await tick();
    expect(wiz().textContent).toContain("Eingeschaltet");
    calls.length = 0;
    (wiz().querySelector(".sw-tile[data-setup-browser]") as any).click();
    await tick();
    await eventually(() => {
      expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/done")).toBe(true);
      expect(wiz()).toBeNull();
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einrichtungsassistent: Browser-Fehler mit neuem Versuch; ohne x86_64 nur ein Hinweis; ohne Docker kein Schritt", async () => {
  setupReset(true);
  fake.SETUP.browser = { docker: true, available: true, reason: null, on: false, running: false, job: { on: true, phase: "failed", percent: null, error: "Chrome ließ sich nicht herunterladen" }, ctl: true };
  try {
    let w = await boot();
    let d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    for (let i = 0; i < 4; i++) { ((wiz().querySelector("[data-setup-next]") || wiz().querySelector("[data-setup-skip]")) as any).click(); await tick(); }
    expect(wiz().querySelector("[role=alert]")!.textContent).toContain("Chrome ließ sich nicht herunterladen");
    expect(wiz().querySelector("[data-browser-on]")!.textContent).toContain("Erneut versuchen");
    await w.happyDOM.abort(); w.close();

    setupReset(true);
    fake.SETUP.browser = { docker: true, available: false, reason: "Chrome gibt es für Linux nur auf x86_64", on: false, running: false, job: null, ctl: true };
    w = await boot(); d = w.document; await tick(100);
    for (let i = 0; i < 4; i++) { ((wiz().querySelector("[data-setup-next]") || wiz().querySelector("[data-setup-skip]")) as any).click(); await tick(); }
    expect(wiz().textContent).toContain("nur auf x86_64");
    expect(wiz().querySelector("[data-browser-on]")).toBeNull();
    expect(wiz().querySelector("[data-setup-next]")).not.toBeNull();
    await w.happyDOM.abort(); w.close();

    setupReset(true);
    fake.SETUP.browser = { docker: false, available: false, reason: "Nur mit der Docker-Installation", on: false, running: false, job: null, ctl: false };
    w = await boot(); d = w.document; await tick(100);
    expect(wiz().querySelectorAll("[data-step-item]").length).toBe(5);
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einrichtungsassistent: App dahinter inert, Escape heißt später, Fokus bleibt bei Abfragen", async () => {
  setupReset(true);
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(true);
    // Shift+Tab von der Überschrift bleibt im Assistenten
    keyDown(w, d.activeElement, "Tab", true);
    expect(wiz().contains(d.activeElement)).toBe(true);
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    (wiz().querySelector("[data-setup-skip]") as any).click();
    await tick();
    fake.SETUP.next.codex = { state: "waiting", url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(80);
    const cp = wiz().querySelector("[data-login-copy]") as any;
    cp.focus();
    const live = wiz().querySelector(".sw-stage");
    fake.SETUP.next.codex = { state: "waiting", url: "https://auth.openai.com/codex/device", code: "ABCD-EFGH" };
    await tick(120);
    await eventually(() => {
      expect(wiz().querySelector("[data-login-codebox]")!.textContent).toContain("ABCD-EFGH");
      expect((d.activeElement as any).hasAttribute("data-login-copy")).toBe(true);
      expect(wiz().querySelector(".sw-stage")).toBe(live);
    });
    calls.length = 0;
    keyDown(w, d.activeElement, "Escape");
    await tick(30);
    await eventually(() => {
      expect(wiz()).toBeNull();
      expect(calls.some(c => c.p === "/api/setup/done")).toBe(true);
      expect(d.querySelector(".panes")!.hasAttribute("inert")).toBe(false);
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einrichtungsassistent: Antigravity mit Google-Konto, Seite öffnen, Code einfügen", async () => {
  setupReset(true);
  fake.SETUP.steps = ["agy"];
  fake.SETUP.accounts = [{ provider: "agy", installed: true, loggedIn: false, account: null }];
  fake.SETUP.logins = { agy: null };
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    const wiz = () => d.querySelector(".setupwiz") as any;
    (wiz().querySelector("[data-setup-next]") as any).click();
    await tick();
    await eventually(() => {
      expect(wiz().querySelector("h2")!.textContent).toBe("Antigravity anmelden");
      expect(wiz().textContent).toContain("Google");
    });
    fake.SETUP.next.agy = { state: "waiting", url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" };
    (wiz().querySelector("[data-login-start]") as any).click();
    await tick(120);
    expect(wiz().querySelector("a[data-login-open]")!.getAttribute("href")).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    const inp = wiz().querySelector("input[data-login-code]") as any;
    inp.value = "4/0Abc";
    calls.length = 0;
    (wiz().querySelector("[data-login-submit]") as any).click();
    await tick();
    await eventually(() => expect(calls.find(c => c.p === "/api/setup/login/agy/code")!.body).toEqual({ code: "4/0Abc" }));
    fake.SETUP.next.agy = { state: "done", account: "alex@example.com" };
    await tick(120);
    await eventually(() => expect(wiz().textContent).toContain("alex@example.com"));
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einstellungen, Konten: Claude wechseln mit Code, Codex mit Einmalcode, GitHub abmelden; Assistent bleibt zu", async () => {
  setupReset(false);
  fake.SETUP.accounts[0] = { provider: "claude", installed: true, loggedIn: true, account: "alex@example.com" };
  fake.SETUP.accounts[1] = { provider: "codex", installed: false, loggedIn: false, account: null };
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(200);
    const g = () => d.getElementById("acctGroup")!;
    // Codex nicht installiert: keine Zeile; Claude und GitHub mit Konto, Wechseln und Abmelden
    expect(g().querySelector('[data-acct="codex"]')).toBeNull();
    expect(g().querySelector('[data-acct="claude"]')!.textContent).toContain("alex@example.com");
    expect(g().querySelector('[data-acct="gh"]')!.textContent).toContain("alexdev");
    expect(g().querySelector('[data-acct-logout="claude"]')).not.toBeNull();

    // Claude wechseln: Anmeldeseite, Code einfügen, Enter schickt ab, fertig lädt die Konten neu
    calls.length = 0;
    fake.SETUP.next.claude = { state: "waiting", url: "https://claude.ai/oauth/authorize?x=1" };
    (g().querySelector('[data-acct-login="claude"]') as any).click();
    await tick(120);
    await eventually(() => {
      expect(calls.some(c => c.m === "POST" && c.p === "/api/setup/login/claude")).toBe(true);
      expect(calls.some(c => c.p === "/api/settings/accounts/claude/logout")).toBe(false);
    });
    const open = g().querySelector('[data-acct-flow="claude"] a') as any;
    expect(open.getAttribute("href")).toBe("https://claude.ai/oauth/authorize?x=1");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toContain("noopener");
    // Während die Anmeldung läuft: nur Abbrechen, kein Wechseln oder Abmelden
    expect(g().querySelector('[data-acct-logout="claude"]')).toBeNull();
    expect(g().querySelector('[data-acct-cancel="claude"]')).not.toBeNull();
    const inp = d.getElementById("acctCode-claude") as any;
    inp.value = "bob#code";
    inp.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    await eventually(() => {
      expect(calls.find(c => c.p === "/api/setup/login/claude/code")!.body).toEqual({ code: "bob#code" });
      expect(g().textContent).toContain("Code wird geprüft");
    });
    fake.SETUP.next.claude = { state: "done", account: "bob@example.com" };
    fake.SETUP.accounts[0] = { provider: "claude", installed: true, loggedIn: true, account: "bob@example.com" };
    await tick(150);
    expect(g().querySelector('[data-acct="claude"]')!.textContent).toContain("bob@example.com");
    expect(g().querySelector('[data-acct-flow="claude"]')).toBeNull();
    expect(d.body.textContent).toContain("Angemeldet als bob@example.com");

    // Abbrechen: Vorgang endet auf dem Server, Zeile wie vorher
    fake.SETUP.next.gh = { state: "waiting", url: "https://github.com/login/device", code: "A60B-F1F6" };
    (g().querySelector('[data-acct-login="gh"]') as any).click();
    await tick(120);
    await eventually(() => {
      expect(g().querySelector(".acctcode")!.textContent).toBe("A60B-F1F6");
      expect(g().textContent).toContain("Warte auf deine Bestätigung");
    });
    // Vorher ersichtlich: das bisherige Konto wird nur hier entfernt, sein Schlüssel bleibt gültig
    expect(g().querySelector("[data-acct-ghnote]")!.textContent).toContain("wird alexdev danach nur von diesem Server entfernt");
    calls.length = 0;
    (g().querySelector('[data-acct-cancel="gh"]') as any).click();
    await tick(80);
    await eventually(() => expect(calls.some(c => c.m === "DELETE" && c.p === "/api/setup/login/gh")).toBe(true));
    expect(g().querySelector('[data-acct-logout="gh"]')).not.toBeNull();

    // GitHub abmelden fragt nach, mit zwei Wegen: nur hier oder Schlüssel auch bei GitHub ungültig machen
    fake.SETUP.logoutFail = "network error";
    (g().querySelector('[data-acct-logout="gh"]') as any).click();
    await tick();
    const sheet = d.getElementById("sheetHost")!;
    expect(sheet.textContent).toContain("Von GitHub abmelden?");
    expect(sheet.textContent).toContain("git push");
    expect(sheet.textContent).toContain("bleibt bei GitHub gültig");
    const btn = (t: string) => [...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === t) as any;
    expect(btn("Abmelden und Schlüssel ungültig machen")).toBeTruthy();
    btn("Nur auf diesem Server abmelden").click();
    await tick(120);
    // Fehler kommt als Meldung, das Konto bleibt
    expect(d.body.textContent).toContain("network error");
    expect(g().querySelector('[data-acct="gh"]')!.textContent).toContain("alexdev");
    (g().querySelector('[data-acct-logout="gh"]') as any).click();
    await tick();
    btn("Abmelden und Schlüssel ungültig machen").click();
    await tick(120);
    await eventually(() => expect(calls.filter(c => c.m === "POST" && c.p === "/api/settings/accounts/gh/logout").map(c => c.body)).toEqual([{ revoke: false }, { revoke: true }]));
    expect(g().querySelector('[data-acct="gh"]')!.textContent).toContain("Nicht angemeldet");
    expect(g().querySelector('[data-acct-login="gh"]')!.textContent).toBe("Anmelden");
    expect(d.querySelector(".setupwiz")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});

test("Einstellungen, Konten: Antigravity erscheint mit Google-Konto und lässt sich abmelden", async () => {
  setupReset(false);
  fake.SETUP.accounts.push({ provider: "agy", installed: true, loggedIn: true, account: "alex@gmail.com" });
  try {
    const w = await boot();
    const d = w.document;
    await tick(100);
    (d.querySelector('[data-tab="settings"]') as any).click();
    await tick(200);
    const g = () => d.getElementById("acctGroup")!;
    const row = await until(() => g().querySelector('[data-acct="agy"]'));
    expect(row.textContent).toContain("Antigravity");
    expect(row.textContent).toContain("alex@gmail.com");
    // kein Wechseln: agy zeigt bei bestehender Anmeldung keine Anmeldeseite
    expect(g().querySelector('[data-acct-login="agy"]')).toBeNull();
    (g().querySelector('[data-acct-logout="agy"]') as any).click();
    await tick();
    expect(d.getElementById("sheetHost")!.textContent).toContain("Von Antigravity abmelden?");
    const btn = [...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Abmelden") as any;
    btn.click();
    await until(() => g().querySelector('[data-acct="agy"]')?.textContent?.includes("Nicht angemeldet"));
    expect(g().querySelector('[data-acct-login="agy"]')!.textContent).toBe("Anmelden");
    await w.happyDOM.abort(); w.close();
  } finally { fake.SETUP = null; }
});
