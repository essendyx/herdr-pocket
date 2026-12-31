// Web-Oberfläche: Agent-Liste: Zeilen, Abschnitte, Schlafende, Verbindung. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, SLEEPER, STATE, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Liste zeigt die Agents aus dem Zustand, arbeitender oben, wartender mit Erlauben", async () => {
  const w = await boot();
  const d = w.document;
  const cards = [...d.querySelectorAll("#listBody .card")];
  expect(cards.length).toBe(2);
  expect(cards[1].textContent).toContain("Firmware-Update");
  expect(d.querySelector("#listBody [data-approve]")).not.toBeNull();
  expect(d.querySelector("#tabBadge")!.textContent).toBe("1");
  await w.happyDOM.abort(); w.close();
});

test("Speicherplatz steht über den Statuszahlen, folgt dem Zustand und verschwindet ohne Werte", async () => {
  const w = await boot(), d = w.document, el = d.getElementById("disk") as any;
  const push = (disk: unknown) => FakeWS.last!.push({ type: "state", data: { ...STATE, disk } });
  expect(el.hidden).toBe(true);
  expect(el.nextElementSibling.id).toBe("counts");
  push({ pct: 75, used: 115, free: 40, total: 154 });
  expect(el.hidden).toBe(false);
  expect(el.textContent).toContain("75 % · 115 GB / 154 GB belegt");
  expect(el.querySelector(".mini").classList.contains("ok")).toBe(true);
  push({ pct: 95, used: 145, free: 8.9, total: 154 });
  expect(el.textContent).toContain("95 % · 145 GB / 154 GB belegt");
  expect(el.querySelector(".mini").classList.contains("over")).toBe(true);
  for (const bad of [null, undefined, {}]) {
    push(bad);
    expect(el.hidden).toBe(true);
    expect(d.querySelectorAll("#listBody .card").length).toBe(2);
  }
  await w.happyDOM.abort(); w.close();
});

test("Verbindungsabbruch zeigt Hinweis, neue Verbindung räumt ihn weg", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.close();
  expect((d.getElementById("connbar") as any).hidden).toBe(false);
  expect(d.getElementById("connbar")!.textContent).toContain("Verbinde neu");
  await new Promise(r => setTimeout(r, 1100));
  FakeWS.last!.push({ type: "state", data: STATE });
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("connbar") as any).hidden).toBe(true);
  expect(d.querySelectorAll("#listBody .card").length).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("herdr nicht erreichbar zeigt eigenen Hinweis", async () => {
  const w = await boot();
  FakeWS.last!.push({ type: "state", data: { ...STATE, ok: false, error: "herdr nicht erreichbar" } });
  expect(w.document.getElementById("connbar")!.textContent).toContain("Keine Verbindung zu herdr");
  await w.happyDOM.abort(); w.close();
});

test("Abgelaufene Anmeldung: nach zwei WebSocket-Abbrüchen wird geprüft und neu geladen", async () => {
  const w = await boot();
  fake.authRedirect = true; FakeWS.refuse = true;
  try {
    FakeWS.last!.close();
    await new Promise(r => setTimeout(r, 1400));
    expect((w as any).__authLost).toBeGreaterThan(0);
  } finally { fake.authRedirect = false; FakeWS.refuse = false; }
  await w.happyDOM.abort(); w.close();
});

test("Zeile zeigt den Projektnamen vorn", async () => {
  const w = await boot();
  const d = w.document;
  const proj = [...d.querySelectorAll("#listBody .card .proj")].map(e => e.textContent);
  expect(proj).toEqual(["idlegame", "smarthome"]);
  await w.happyDOM.abort(); w.close();
});

test("Eine Liste statt Gruppen: arbeitende zuerst, dann, was dich braucht, darunter alles nach Zeit; kein Umschalter, kein festes Feld", async () => {
  const w = await boot();
  const d = w.document;
  const ids = (k: string) => [...d.querySelectorAll('#listBody [data-k="' + k + '"] .card')].map(c => c.getAttribute("data-card"));
  expect(d.querySelector("[data-group]")).toBeNull();
  expect(d.getElementById("liveBar")).toBeNull();
  // Der arbeitende Agent steht ganz oben, darunter der wartende mit Zahl und Freigabe
  expect([...d.querySelectorAll("#listBody .card")].map(c => c.getAttribute("data-card"))).toEqual(["w1:p2", "w1:p1"]);
  expect(ids("l-work")).toEqual(["w1:p2"]);
  expect(d.querySelector('#listBody [data-k="h-need"]')!.textContent).toBe("Braucht dich1");
  expect(ids("l-need")).toEqual(["w1:p1"]);
  expect(d.querySelector('#listBody [data-k="l-need"] [data-approve]')).not.toBeNull();
  // Fertig und noch nicht angesehen steht unter eigener Überschrift und zählt nicht bei "Braucht dich" (wie die Zahl am
  // Tab); ansehen lässt es nach unten rutschen
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await tick();
  await eventually(() => expect(ids("l-done")).toEqual(["w1:p2"]));
  expect(ids("l-need")).toEqual(["w1:p1"]);
  expect(d.querySelector('#listBody [data-k="h-need"]')!.textContent).toBe("Braucht dich1");
  expect(d.querySelector('#listBody [data-k="h-done"]')!.textContent).toBe("Fertig1Als gesehen markieren");
  (d.querySelector("#listBody [data-clear]") as any).click();
  await tick();
  await eventually(() => {
    expect(ids("l-need")).toEqual(["w1:p1"]);
    expect(d.querySelector('#listBody [data-k="h-recent"]')!.textContent).toBe("Zuletzt");
    expect(ids("l-recent")).toEqual(["w1:p2"]);
  });
  // Braucht dich niemand, entfallen beide Überschriften
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [{ ...STATE.agents[1], status: "idle" }] } });
  await tick();
  await eventually(() => {
    expect(d.querySelectorAll("#listBody .section-h").length).toBe(0);
    expect(ids("l-recent")).toEqual(["w1:p2"]);
  });
  await w.happyDOM.abort(); w.close();
});

test("Jeder Agent ist eine Karte: Projekt oben, Titel darunter, Ordner und Branch im Tooltip", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, branch: "feature/x", title: "idlegame" } : a) } });
  await tick();
  const row = d.querySelector('#listBody [data-card="w1:p2"]')!;
  expect(row.classList.contains("arow")).toBe(true);
  expect(row.querySelector(".proj")!.textContent).toBe("idlegame");
  // Heißt der Agent wie das Projekt, steht der Name nur einmal da
  expect(row.querySelector(".title")!.textContent).toBe("");
  expect(d.querySelector('#listBody [data-card="w1:p1"] .title')!.textContent).toBe("Firmware-Update");
  expect(row.querySelector(".cardhit")!.getAttribute("title")).toBe("~/src/idlegame · feature/x");
  expect(row.querySelectorAll(".rline").length).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("Arbeitende tauschen die Plätze nicht, wenn nur ihre letzte Ausgabe wechselt: es zählt der Beginn der Arbeit", async () => {
  const w = await boot();
  const d = w.document;
  const t0 = Date.now() - 600_000;
  const push = (l1: number, l2: number) => FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) =>
    a.id === "w1:p1" ? { ...a, status: "working", dialog: null, since: t0, lastActive: l1 } : { ...a, status: "working", since: t0 + 60_000, lastActive: l2 }) } });
  const order = () => [...d.querySelectorAll('#listBody [data-k="l-work"] .card')].map(c => c.getAttribute("data-card"));
  push(Date.now(), Date.now() - 60_000);
  await tick();
  await eventually(() => expect(order()).toEqual(["w1:p2", "w1:p1"]));
  push(Date.now() - 60_000, Date.now());
  await tick();
  await eventually(() => expect(order()).toEqual(["w1:p2", "w1:p1"]));
  await w.happyDOM.abort(); w.close();
});

test("Gemischte Status: arbeitende stehen oben, gleich welcher Art, und wechseln mit dem Status den Platz", async () => {
  const w = await boot(), d = w.document, now = Date.now(), base = { ...STATE.agents[1], dialog: null } as any;
  const mk = (n: number, kind: string, status: string, min: number) => ({ ...base, id: "w1:p" + n, sessionId: "m" + n, kind, status, cwd: "/home/alex/src/m" + n, project: "m" + n, since: now - min * 60_000, lastActive: now - min * 60_000 });
  const l = [mk(1, "claude", "idle", 1), mk(2, "claude", "working", 30), mk(3, "codex", "working", 20), mk(4, "opencode", "working", 10), mk(5, "codex", "idle", 5), mk(6, "claude", "done", 2), mk(7, "opencode", "blocked", 3)];
  const order = () => [...d.querySelectorAll("#listBody .card")].map(c => c.getAttribute("data-card")!.slice(4)).join("");
  const push = async (agents: any[], want: string) => { FakeWS.last!.push({ type: "state", data: { ...STATE, agents } }); await eventually(() => expect(order()).toBe(want)); };
  await push(l, "4327615");
  // Nur bereit und arbeitend: eine Liste ohne Überschriften
  await push(l.slice(0, 5), "43215");
  expect(d.querySelectorAll("#listBody .section-h").length).toBe(0);
  // Codex wird fertig und gesehen, der erste fängt an
  await push(l.slice(0, 5).map(a => a.id === "w1:p3" ? { ...a, status: "idle" } : a.id === "w1:p1" ? { ...a, status: "working" } : a), "14253");
  // Projekt mit mehreren Agents: arbeitet einer, steht die Karte oben, auch wenn sie einen anderen zeigt
  const two = [l[0], { ...l[5], cwd: "/home/alex/src/x" }, { ...l[1], cwd: "/home/alex/src/x" }, l[6]];
  await push(two, "671");
  await w.happyDOM.abort(); w.close();
});

test("Angeheftete Agents gibt es nicht mehr: keine Nadel, kein Filter, kein Eintrag im Agent-Menü", async () => {
  const w = await boot();
  const d = w.document;
  // Auch wenn ein älterer Server das Feld noch mitschickt
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, pinned: true } : a), sleeping: [{ ...SLEEPER, pinned: true }] } });
  await tick();
  await eventually(() => expect(d.querySelector("#listBody [data-pin-agent], #listBody [data-pin-session], #listBody .pintg")).toBeNull());
  expect(d.querySelector('#counts [data-filter="pinned"]')).toBeNull();
  expect([...d.querySelectorAll("#counts [data-filter]")].map(x => x.getAttribute("data-filter"))).toEqual(["blocked", "working", "done", "idle"]);
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-agent-menu]") as any).click();
  const menu = [...d.querySelectorAll("#sheetHost [data-act]")].map(x => x.textContent);
  expect(menu.length).toBeGreaterThan(3);
  for (const l of ["Anheften", "Lösen", "Nicht mehr anheften"]) expect(menu).not.toContain(l);
  await w.happyDOM.abort(); w.close();
});

test("Zuletzt: wer zuletzt geantwortet hat, steht oben", async () => {
  const [a1, a2] = STATE.agents as any[], o1 = a1.lastActive, o2 = a2.lastActive, s1 = a1.status, s2 = a2.status;
  a1.status = "idle"; a2.status = "idle"; a1.lastActive = Date.now(); a2.lastActive = Date.now() - 3600_000;
  const order = (d: any) => [...d.querySelectorAll('#listBody [data-k="l-recent"] .card')].map((c: any) => c.getAttribute("data-card"));
  try {
    let w = await boot();
    expect(order(w.document)).toEqual(["w1:p1", "w1:p2"]);
    await w.happyDOM.abort(); w.close();
    a1.lastActive = Date.now() - 7200_000;
    w = await boot();
    expect(order(w.document)).toEqual(["w1:p2", "w1:p1"]);
    await w.happyDOM.abort(); w.close();
  } finally { a1.lastActive = o1; a2.lastActive = o2; a1.status = s1; a2.status = s2; }
});

test("Vom Server als gesehen gemeldeter Agent erscheint als 'bereit', ohne lokale Markierung", async () => {
  const a = STATE.agents[1] as any, old = a.status;
  a.status = "done"; a.seen = true;
  try {
    const w = await boot();
    const d = w.document;
    expect(d.getElementById("counts")!.textContent!.replace(/\s+/g, "")).toContain("0fertig");
    await w.happyDOM.abort(); w.close();
  } finally { a.status = old; delete a.seen; }
});

test("Neu gestarteter Agent ohne Nachrichten steht oben (Startzeit zählt)", async () => {
  const [a1, a2] = STATE.agents as any[], o1 = a1.lastActive, o2 = a2.lastActive, s2 = a2.since, t1 = a1.status, t2 = a2.status;
  a1.status = "idle"; a2.status = "idle"; a1.lastActive = Date.now() - 60_000; a2.lastActive = null; a2.since = Date.now();
  try {
    const w = await boot(), d = w.document;
    expect([...d.querySelectorAll('#listBody [data-k="l-recent"] .card')].map(c => c.getAttribute("data-card"))).toEqual(["w1:p2", "w1:p1"]);
    await w.happyDOM.abort(); w.close();
  } finally { a1.lastActive = o1; a2.lastActive = o2; a2.since = s2; a1.status = t1; a2.status = t2; }
});

test("Freigabe mit Countdown: Uhr läuft lokal herunter, in Karte und Liste", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  a.dialog = { hash: "cd00000000000000", kind: "permission", title: "", question: "Do you want to proceed?", detail: "npm run deploy", options: ["Yes", "No"], descs: ["", ""], freeText: null, autoBlock: 38, deny: 2 };
  try {
    const w = await boot();
    const d = w.document;
    expect(d.querySelector('.card[data-card="w1:p1"] .autoblock')!.textContent).toContain("0:38");
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const cd = d.querySelector(".feed .perm .autoblock") as any;
    expect(cd.textContent).toContain("automatisch abgelehnt");
    expect(cd.textContent).toContain("0:38");
    await new Promise(r => setTimeout(r, 2100));
    expect((d.querySelector(".feed .perm .autoblock") as any).textContent).not.toContain("0:38");
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("Schlafende Agents stehen ausgegraut in der normalen Liste, nach letzter Nachricht sortiert; Tippen weckt und öffnet", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER, { ...SLEEPER, sessionId: "s8", cwd: "/home/alex/src/neu", title: "Ganz neu", lastActive: Date.now() + 1000 }] } });
  await new Promise(r => setTimeout(r, 20));
  expect([...d.querySelectorAll("#listBody .section-h")].some(x => x.textContent!.includes("Schlafend"))).toBe(false);
  const cards = [...d.querySelectorAll("#listBody .card")];
  const wk = (c: any) => c.querySelector("[data-wake]")?.getAttribute("data-wake");
  const iOld = cards.findIndex(c => wk(c) === "s9"), iNew = cards.findIndex(c => wk(c) === "s8");
  expect(iNew).toBeGreaterThanOrEqual(0);
  expect(iNew).toBeLessThan(iOld);
  const card = cards[iOld];
  expect(card.classList.contains("sleeping")).toBe(true);
  expect(card.textContent).toContain("Schläft");
  expect(card.querySelector(".proj")!.textContent).toBe("alt");
  // Statusfilter zeigt nur laufende
  (d.querySelector('[data-filter="working"]') as any).click();
  expect(d.querySelector("[data-wake]")).toBeNull();
  (d.querySelector('[data-filter="working"]') as any).click();
  calls.length = 0;
  (d.querySelector('#listBody .cardhit[data-wake="s9"]')!.closest(".card")!.querySelector(".title") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(calls.find(c => c.p === "/api/sleeping/s9/wake")?.m).toBe("POST");
  expect(d.querySelector("#app")!.getAttribute("data-mview")).toBe("main");
  await w.happyDOM.abort(); w.close();
});

test("Schlafende: das X will zweimal getippt werden, dann DELETE, ohne aufzuwecken", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-forget="s9"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  // Erstes Tippen: scharf (bleibt beim Neuzeichnen), keine Rückfrage, nichts geht raus
  expect(d.querySelector("#sheetHost h2")).toBeNull();
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector('[data-forget="s9"]')!.classList.contains("armed")).toBe(true);
  (d.querySelector('[data-forget="s9"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/sleeping/s9")?.m).toBe("DELETE");
  expect(calls.some(c => c.p.endsWith("/wake"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Schlafen legen schickt sleep; Einstellungen speichern die Stundenzahl", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done", kind: "claude" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-agent-menu]") as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Schlafen legen") as any;
  expect(b).not.toBeUndefined();
  calls.length = 0;
  b.click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/sleep")?.m).toBe("POST");
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  calls.length = 0;
  (d.querySelector('[data-sleep-hours="6"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")?.body.sleepHours).toBe(6);
  expect(d.querySelector('[data-sleep-hours="6"]')!.getAttribute("aria-pressed")).toBe("true");
  await w.happyDOM.abort(); w.close();
});

test("Zusammenfassung oben in der Liste: Kennzahlen, Antippen öffnet, Zusammenfassen und Gelesen gehen an den Server", async () => {
  fake.BRIEF = true;
  const w = await boot();
  const d = w.document;
  await new Promise(r => setTimeout(r, 50));
  const b = d.querySelector(".brief")!;
  expect(b.querySelector(".bs")!.textContent).toBe("2 Agents · 1 Commit · 2 Dateien · 1,50 $");
  expect(b.querySelectorAll(".bitem").length).toBe(2);
  expect(b.querySelector(".bitem .bx")!.textContent).toBe("Fertig, alles grün.");
  expect(b.querySelector('.bitem[data-wake="s9"]')).not.toBeNull();
  calls.length = 0;
  (d.querySelector("[data-brief-sum]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.some(c => c.p === "/api/brief/summarize" && c.m === "POST")).toBe(true);
  expect(d.querySelector(".bitem .bx.ai")!.textContent).toBe("Login fertig, nichts offen.");
  (d.querySelector("[data-brief-toggle]") as any).click();
  expect(d.querySelector(".bitems")).toBeNull();
  (d.querySelector("[data-brief-toggle]") as any).click();
  (d.querySelector("[data-brief-seen]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.some(c => c.p === "/api/brief/seen" && c.m === "POST")).toBe(true);
  (d.querySelector('.bitem[data-brief-open="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".feed")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
  fake.BRIEF = undefined;
});

test("Zusammenfassung über der Liste: ohne Angabe aus, der Schalter in den Einstellungen blendet sie ein und wieder aus", async () => {
  calls.length = 0;
  const w = await boot();
  const d = w.document;
  await new Promise(r => setTimeout(r, 50));
  expect(d.querySelector(".brief")).toBeNull();
  expect(calls.some(c => c.p === "/api/brief")).toBe(false);
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  const sw = d.querySelector('[data-sw="brief"]') as any;
  expect(sw.getAttribute("aria-checked")).toBe("false");
  calls.length = 0;
  sw.click();
  await new Promise(r => setTimeout(r, 50));
  expect(sw.getAttribute("aria-checked")).toBe("true");
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")?.body.brief).toBe(true);
  expect(calls.some(c => c.p === "/api/brief" && c.m === "GET")).toBe(true);
  (d.querySelector('[data-tab="agents"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(d.querySelector(".brief")).not.toBeNull();
  // wieder aus: die Karte verschwindet
  (d.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  calls.length = 0;
  (d.querySelector('[data-sw="brief"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")?.body.brief).toBe(false);
  (d.querySelector('[data-tab="agents"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(d.querySelector(".brief")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("WebSocket: Neuversuch und Rückkehr in die App öffnen nur eine Verbindung", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.count = 0;
  FakeWS.last!.close();
  // Rückkehr in die App vor dem geplanten Neuversuch
  d.dispatchEvent(new w.Event("visibilitychange"));
  await tick(30);
  await eventually(() => expect(FakeWS.count).toBe(1));
  const cur = FakeWS.last!;
  await tick(1200);
  await eventually(() => {
    expect(FakeWS.count).toBe(1);
    expect(FakeWS.last).toBe(cur);
  });
  await w.happyDOM.abort(); w.close();
});

test("Neu verbunden: offener Chat und Zeitleiste werden nachgeladen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  calls.length = 0;
  FakeWS.last!.close();
  await tick(1150);
  await eventually(() => {
    expect(calls.some(c => c.p === "/api/agents/w1:p2/feed")).toBe(true);
    expect(calls.some(c => c.p === "/api/activity")).toBe(true);
  });
  await w.happyDOM.abort(); w.close();
});

test("Listenkarten: keine Knöpfe im Knopf, Freigabe ist ein echter Knopf, Fokus bleibt beim Neuzeichnen", async () => {
  const w = await boot();
  const d = w.document;
  expect(d.querySelectorAll("#listBody button button, #listBody button [role=button]").length).toBe(0);
  expect(d.querySelector("#listBody [data-approve]")!.tagName).toBe("BUTTON");
  const btn = d.querySelector('#listBody [data-card="w1:p1"] [data-approve]') as any;
  btn.focus();
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, lastActive: Date.now() })) } });
  await tick(30);
  await eventually(() => expect((d.activeElement as any).hasAttribute("data-approve")).toBe(true));
  // Die Karte hat sich nicht geändert: sie wird nicht neu gebaut, der Knopf bleibt dasselbe Element
  expect(d.activeElement === btn).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Neue Anfrage: Knopf nur bei untätigen Agents, erst das zweite Tippen schickt newchat und öffnet den Chat", async () => {
  const w = await boot();
  const d = w.document;
  // Der eine wartet auf eine Freigabe, der andere arbeitet: kein Knopf
  expect(d.querySelector("#listBody [data-newchat]")).toBeNull();
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, status: "idle" } : a), sleeping: [SLEEPER] } });
  await tick();
  // Nur der untätige, nicht der wartende und nicht der schlafende
  const btns = [...d.querySelectorAll("#listBody [data-newchat]")] as any[];
  expect(btns.map(b => b.getAttribute("data-newchat"))).toEqual(["w1:p2"]);
  // Liegt beim Überfahren über der Zeit, hat also keinen eigenen Platz in der Zeile
  expect(btns[0].classList.contains("hov")).toBe(true);
  expect(btns[0].parentElement.classList.contains("hasnew")).toBe(true);
  const btn = () => d.querySelector('#listBody [data-newchat="w1:p2"]') as any;
  // Erstes Tippen: nur scharf (rot, Hinweis), keine Rückfrage, nichts geht raus, der Chat bleibt zu
  calls.length = 0;
  btn().click();
  await tick();
  await eventually(() => {
    expect(d.querySelector("#sheetHost h2")).toBeNull();
    expect(btn().classList.contains("armed")).toBe(true);
    expect(d.querySelector("#toast")!.textContent).toContain("Nochmal tippen");
    expect(calls.some(c => c.p.endsWith("/newchat"))).toBe(false);
    expect(w.location.hash).not.toBe("#agent-w1-p2");
  });
  // Bleibt scharf, auch wenn die Liste neu gezeichnet wird
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, status: "idle", title: "Prio 1 " } : a), sleeping: [SLEEPER] } });
  await tick();
  await eventually(() => expect(btn().classList.contains("armed")).toBe(true));
  // Zweites Tippen: der Server bekommt den Auftrag, der Chat geht auf
  btn().click();
  await tick(150);
  await eventually(() => {
    expect(d.querySelector("#sheetHost h2")).toBeNull();
    expect(calls.filter(c => c.p === "/api/agents/w1:p2/newchat").map(c => c.m)).toEqual(["POST"]);
    expect(d.querySelector('#agTabs [aria-selected="true"]')!.textContent).toContain("Prio 1");
  });
  await w.happyDOM.abort(); w.close();
});

test("Neue Anfrage: nach kurzer Zeit ist der Knopf nicht mehr scharf, ein späteres Tippen schickt noch nichts", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, status: "idle" } : a) } });
  await tick();
  const btn = () => d.querySelector('#listBody [data-newchat="w1:p2"]') as any;
  calls.length = 0;
  btn().click();
  await tick(2700);
  await eventually(() => expect(btn().classList.contains("armed")).toBe(false));
  btn().click();
  await tick(150);
  await eventually(() => {
    expect(calls.some(c => c.p.endsWith("/newchat"))).toBe(false);
    expect(btn().classList.contains("armed")).toBe(true);
  });
  await w.happyDOM.abort(); w.close();
});

test("Liste: Marke Leitung, Marke von <Projekt>, wartender Plan mit Knopf Entscheiden", async () => {
  const st = STATE as any, [a1, a2] = st.agents, was = [{ ...a1 }, { ...a2 }];
  try {
    // p2 ist Leitagent mit wartendem Plan (Status unverändert), p1 sein Teilagent
    Object.assign(a2, { status: "done", lead: true, leadPlan: { mission: "m1", count: 3 } });
    Object.assign(a1, { status: "idle", dialog: null, parent: "w1:p2", task: "t1", origin: "lead" });
    const w = await boot(); const d = w.document;
    const lead = d.querySelector('[data-card="w1:p2"]')!, child = d.querySelector('[data-card="w1:p1"]')!;
    expect(lead.querySelector(".leadmark")!.textContent).toBe("Leitung");
    expect(child.querySelector(".leadmark")).toBeNull();
    expect(child.querySelector(".childmark")!.textContent).toBe("von idlegame");
    expect(child.querySelector(".originmark")).not.toBeNull();
    expect(lead.classList.contains("is-blocked")).toBe(true);
    expect(lead.querySelector(".ask code")!.textContent).toBe("Plan mit 3 Teilaufgaben");
    expect(lead.querySelector(".ask [data-agent]")!.textContent).toBe("Entscheiden");
    expect(d.querySelector("#tabBadge")!.textContent).toBe("1");
    await w.happyDOM.abort(); w.close();
    // Lead nicht in der Liste: Teilagent ohne Namen; ohne Plan keine Entscheidungszeile
    delete a2.leadPlan; a1.parent = "w9:p9"; a2.status = "idle";
    const w2 = await boot(); const d2 = w2.document;
    expect(d2.querySelector('[data-card="w1:p1"] .childmark')!.textContent).toBe("Teilagent");
    expect(d2.querySelector('[data-card="w1:p2"] .ask')).toBeNull();
    await w2.happyDOM.abort(); w2.close();
  } finally { Object.keys(a1).forEach(k => delete a1[k]); Object.keys(a2).forEach(k => delete a2[k]); Object.assign(a1, was[0]); Object.assign(a2, was[1]); }
});
