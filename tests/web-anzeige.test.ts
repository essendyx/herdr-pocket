// Web-Oberfläche: richtige Anzeige bei Fehlern, Suche, Verbindungspausen und Namen des Nutzers. Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, eventually, fake, FakeWS, openSettings, setupReset, STATE, tick, until, useWebServer, withBrowser } from "./helpers/web.ts";

useWebServer();

const end = async (w: any) => { await w.happyDOM.abort(); w.close(); };
const agents = (f: (a: any) => any) => ({ ...STATE, agents: STATE.agents.map((a: any) => ({ ...a, ...(f(a) || {}) })) });
const push = (data: any) => FakeWS.last!.push({ type: "state", data });
async function english(fn: () => Promise<void>) { fake.LANG = "en"; try { await fn(); } finally { fake.LANG = "de"; } }

test("Als gesehen markieren trifft nur Agents, die die Suche übrig lässt", async () => {
  const w = await boot(), d = w.document;
  push(agents(() => ({ status: "done", dialog: null })));
  await until(() => d.querySelector('[data-k="h-done"]'));
  const q = d.querySelector("#q") as any;
  q.value = "idlegame"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await eventually(() => expect(d.querySelectorAll('[data-k="l-done"] .card').length).toBe(1));
  calls.length = 0;
  (d.querySelector("[data-clear]") as any).click();
  await eventually(() => expect(calls.some(c => c.m === "POST" && c.p === "/api/seen")).toBe(true));
  expect(JSON.stringify(calls.find(c => c.p === "/api/seen")!.body)).toContain("w1:p2");
  expect(JSON.stringify(calls.find(c => c.p === "/api/seen")!.body)).not.toContain("w1:p1");
  await end(w);
});

test("Änderungen und Zweitmeinung: Ladefehler steht da, Neu laden holt sie nach", async () => {
  const id = "w1:p2", R = ["GET /api/agents/" + id + "/changes", "GET /api/agents/" + id + "/zweitmeinung"];
  fake.FAIL = Object.fromEntries(R.map(r => [r, "Zeitüberschreitung"]));
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(60);
    (d.querySelector('[data-view="changes"]') as any).click();
    await until(() => d.querySelector("[data-changes-reload]"));
    await until(() => d.querySelector("[data-zm-reload]"));
    expect(d.body.textContent).toContain("Änderungen nicht geladen: Zeitüberschreitung");
    expect(d.body.textContent).toContain("Zweitmeinung nicht geladen: Zeitüberschreitung");
    expect(d.body.textContent).not.toContain("noch nichts geändert");
    fake.FAIL = {};
    (d.querySelector("[data-changes-reload]") as any).click();
    (d.querySelector("[data-zm-reload]") as any).click();
    await eventually(() => {
      expect(!!d.querySelector("[data-changes-reload]")).toBe(false);
      expect(!!d.querySelector("[data-zm-reload]")).toBe(false);
      expect(d.body.textContent).toContain("a.ts");
    });
    await end(w);
  } finally { fake.FAIL = {}; }
});

test("Übersicht: Ladefehler mit Neu laden", async () => {
  fake.FAIL = { "GET /api/overview": "Zeitüberschreitung" };
  (STATE as any).projectsRoot = "/home/alex/src";
  try {
    const w = await boot(), d = w.document;
    (w as any).HerdrApp.setTab("projects");
    (d.querySelector('[data-project="/home/alex/src/idlegame"]') as any).click();
    await until(() => (d.body.textContent || "").includes("Übersicht nicht geladen: Zeitüberschreitung"));
    fake.FAIL = {};
    (d.querySelector("[data-ov-reload]") as any).click();
    await eventually(() => expect(d.body.textContent).not.toContain("Übersicht nicht geladen"));
    await end(w);
  } finally { fake.FAIL = {}; delete (STATE as any).projectsRoot; }
});

test("Auftragsliste wird nach einer Verbindungspause neu geladen", async () => {
  const w = await boot();
  await tick(60);
  calls.length = 0;
  FakeWS.last!.close();
  await until(() => calls.some(c => c.m === "GET" && c.p === "/api/jobs"), 6000);
  expect(calls.some(c => c.p === "/api/jobs")).toBe(true);
  await end(w);
});

test("Befehlsliste gilt nur für dieselbe Art im selben Ordner", async () => {
  const w = await boot(), d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await until(() => d.querySelector("#msg"));
  const type = (v: string) => { const t = d.querySelector("#msg") as any; t.value = v; t.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const n = () => calls.filter(c => c.p.endsWith("/commands")).length;
  calls.length = 0;
  type("/c"); await eventually(() => expect(n()).toBe(1));
  await tick(60); type("/cl"); await tick(60);
  expect(n()).toBe(1);
  push(agents(a => a.id === "w1:p2" ? { kind: "codex", sessionId: "s9" } : null));
  await tick(80);
  type("/c"); await eventually(() => expect(n()).toBe(2));
  await end(w);
});

test("Englisch: Namen des Nutzers bleiben in Rückfragen und im Browser-Kopf unübersetzt", async () => {
  await english(async () => {
    const w = await boot(), d = w.document, H = (w as any).HerdrApp, I = (w as any).I18N;
    H.confirmSheet(H.T("„{titel}“ verschwindet aus der Liste. Die Sitzung selbst bleibt erhalten, fortsetzen geht dann nur noch im Terminal mit {befehl}.", { titel: "Speichern fertig", befehl: H.resumeCmd("codex") }), "Speichern", [{ l: "Abbrechen" }], { raw: true });
    I.apply();
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("“Speichern fertig” disappears from the list. The session itself is kept, resuming is then only possible in the terminal with codex resume.");
    expect(d.querySelector("#sheetHost .hint")!.textContent).toBe("Speichern");
    expect(d.querySelector("#sheetHost [data-act]")!.textContent).toBe("Cancel");
    H.confirmSheet("Pushen?", "", [{ l: "Abbrechen" }]);
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Push?");
    const S = withBrowser(true);
    push({ ...S, agents: S.agents.map((a: any) => a.id === "w1:p2" ? { ...a, project: "Speichern", title: "Kosten und Fertig" } : a) });
    await tick(60);
    (d.querySelector('[data-tab="browser"]') as any).click();
    await until(() => d.querySelector(".bwho"));
    I.apply();
    expect(d.querySelector(".bwho")!.textContent).toContain("Speichern");
    expect(d.querySelector(".bwho")!.textContent).toContain("Kosten und Fertig");
    await end(w);
  });
});

test("Ab hier neu bleibt nach einer Systemmeldung im Verlauf, back zählt sie mit wie der Server", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  const feed = [{ t: "user", v: "eins" }, { t: "text", v: "ok" }, { t: "user", v: '<event kind="repl-eval">x</event>' }, { t: "user", v: "zwei" }];
  const box = d.createElement("div");
  box.innerHTML = '<div id="feedScroll"><div class="msg-user">eins</div><div class="msg-sys">Systemmeldung</div><div class="msg-user">zwei</div></div>';
  d.body.appendChild(box);
  const els = [...box.querySelectorAll(".msg-user")];
  expect(H.rewindTarget(els[0], feed)).toEqual({ back: 3, text: "eins" });
  expect(H.rewindTarget(els[1], feed)).toEqual({ back: 1, text: "zwei" });
  await end(w);
});

test("Einrichtung: abgelehnter Anmeldecode wird gemeldet", async () => {
  setupReset(true);
  fake.FAIL = { "POST /api/setup/login/claude/code": "Der Code sieht nicht richtig aus" };
  try {
    const w = await boot(), d = w.document;
    await until(() => d.querySelector("[data-setup-next]"));
    (d.querySelector("[data-setup-next]") as any).click();
    await until(() => d.querySelector("[data-login-start]"));
    fake.SETUP.next.claude = { state: "waiting", url: "https://claude.ai/oauth/authorize?x=1", needsCode: true };
    (d.querySelector("[data-login-start]") as any).click();
    await until(() => d.querySelector("input[data-login-code]"));
    (d.querySelector("input[data-login-code]") as any).value = "falsch";
    (d.querySelector("[data-login-submit]") as any).click();
    await until(() => d.querySelector(".sw-alert"));
    expect(d.querySelector(".sw-alert")!.textContent).toContain("Der Code sieht nicht richtig aus");
    expect(!!d.querySelector("input[data-login-code]")).toBe(true);
    // Die laufende Abfrage nimmt die Meldung nicht wieder weg
    await tick(400);
    expect(!!d.querySelector(".sw-alert")).toBe(true);
    await end(w);
  } finally { fake.FAIL = {}; setupReset(false); }
});

test("CI: Fehlerzeilen ab dem vierten roten Job auf Knopfdruck", async () => {
  const id = "w1:p2", w = await boot(), d = w.document;
  const real = (w as any).HerdrApi.get;
  // Fünf rote Jobs statt der zwei aus der Attrappe
  (w as any).HerdrApi.get = async (p: string) => {
    const r = await real(p);
    return /\/git\/ci\/7$/.test(p) ? { ...r, jobs: [70, 71, 72, 73, 74].map(n => ({ id: n, name: "Job " + n, state: "fail", failedStep: "bun test", dur: 1000 })) } : r;
  };
  (d.querySelector('[data-agent="' + id + '"]') as any).click();
  await tick(60);
  (d.querySelector('.segv [data-view="ci"]') as any).click();
  await until(() => d.querySelector('[data-ci-run="7"]'));
  (d.querySelector('[data-ci-run="7"]') as any).click();
  await until(() => d.querySelectorAll("[data-ci-log]").length === 2);
  await eventually(() => expect(d.body.textContent).not.toContain("Lade Fehlerzeilen"));
  (d.querySelector('[data-ci-log="73"]') as any).click();
  await eventually(() => expect([...d.querySelectorAll("[data-ci-log]")].map((b: any) => b.dataset.ciLog)).toEqual(["74"]));
  await end(w);
});

test("Einrichtung: Kachel unter Optional öffnet den Bereich, in dem die Gruppe liegt", async () => {
  setupReset(true);
  fake.SETUP.accounts.forEach((a: any) => { a.loggedIn = true; });
  try {
    const w = await boot(), d = w.document;
    await until(() => d.querySelector("[data-setup-next]"));
    for (let i = 0; i < 6 && !d.querySelector("[data-setup-goto]"); i++) { (d.querySelector("[data-setup-next]") as any).click(); await tick(60); }
    (d.querySelector('[data-setup-goto="voiceGroup"]') as any).click();
    await until(() => d.querySelector("#voiceGroup"));
    await eventually(() => expect(d.querySelector('[data-sset="voice"]')!.getAttribute("aria-current") || d.querySelector('[data-sset="voice"]')!.className).toMatch(/true|page|on/));
    await end(w);
  } finally { setupReset(false); }
});

test("Hinweis zum zuletzt geöffneten Agent erscheint, wenn ein anderer Tab offen ist", async () => {
  const w = await boot(), d = w.document;
  const done = () => FakeWS.last!.push({ type: "activity", entry: { t: Date.now(), s: "done", pane: "w1:p2", project: "idlegame", w: "fertig", d: "" } });
  const shown = () => d.getElementById("banner")!.classList.contains("show");
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(60);
  done(); await tick(30);
  expect(shown()).toBe(false);
  (w as any).HerdrApp.setTab("settings");
  done();
  await eventually(() => expect(shown()).toBe(true));
  await end(w);
});
