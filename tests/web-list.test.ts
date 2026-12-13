// Web-Oberfläche: Agent-Liste: Karten, Gruppen, Anheften, Schlafende, Verbindung. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, fake, FakeWS, SLEEPER, STATE, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Liste zeigt die Agents aus dem Zustand, wartender oben mit Erlauben", async () => {
  const w = await boot();
  const d = w.document;
  const cards = [...d.querySelectorAll("#listBody .card")];
  expect(cards.length).toBe(2);
  expect(cards[0].textContent).toContain("Firmware-Update");
  expect(d.querySelector("#listBody [data-approve]")).not.toBeNull();
  expect(d.querySelector("#tabBadge")!.textContent).toBe("1");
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

test("Karte zeigt den Projektnamen deutlich als eigene Zeile", async () => {
  const w = await boot();
  const d = w.document;
  const proj = [...d.querySelectorAll("#listBody .card .proj")].map(e => e.textContent);
  expect(proj).toEqual(["smarthome", "idlegame"]);
  await w.happyDOM.abort(); w.close();
});

test("Agents nach Projekt gruppieren: Umschalter, Projekt als Überschrift, Wahl bleibt gespeichert", async () => {
  const w = await boot();
  const d = w.document;
  const btn = d.querySelector('[data-group="project"]') as any;
  expect(btn).not.toBeNull();
  btn.click();
  await new Promise(r => setTimeout(r, 20));
  const heads = [...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent);
  expect(heads.sort()).toEqual(["idlegame", "smarthome"]);
  expect(d.querySelectorAll("#listBody .card").length).toBe(2);
  // In der Gruppe steht das Projekt schon oben, nicht noch einmal auf der Karte
  expect(d.querySelectorAll("#listBody .card .proj").length).toBe(0);
  expect(w.localStorage.getItem("herdr:group")).toBe('"project"');
  (d.querySelector('[data-group="status"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect(d.querySelectorAll("#listBody .proj-h").length).toBe(0);
  w.localStorage.removeItem("herdr:group");
  await w.happyDOM.abort(); w.close();
});

test("Angeheftete Agents stehen oben in eigenem Abschnitt", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, pinned: true } : a) } });
  await new Promise(r => setTimeout(r, 20));
  const first = d.querySelector("#listBody .section-h")!;
  expect(first.textContent).toContain("Angeheftet");
  const cards = [...d.querySelectorAll("#listBody .card")];
  expect(cards.length).toBe(2);
  expect(cards[0].getAttribute("data-card")).toBe("w1:p2");
  expect(cards[0].querySelector('.pintg[aria-pressed="true"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Angeheftete bleiben in der Reihenfolge des Anheftens, auch wenn sich die Aktivität ändert", async () => {
  const w = await boot();
  const d = w.document;
  const push = (t1: number, t2: number) => FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) =>
    a.id === "w1:p1" ? { ...a, pinned: true, pinOrder: 1, status: "working", since: t1, lastActive: t1 } : { ...a, pinned: true, pinOrder: 0, status: "working", since: t2, lastActive: t2 }) } });
  const order = () => [...d.querySelectorAll('#listBody [data-k="l-pin"] .card')].map(c => c.getAttribute("data-card"));
  push(Date.now(), Date.now() - 60_000);
  await tick();
  expect(order()).toEqual(["w1:p2", "w1:p1"]);
  push(Date.now() - 60_000, Date.now());
  await tick();
  expect(order()).toEqual(["w1:p2", "w1:p1"]);
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Anheften schickt pinned true an den Server", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-agent-menu]") as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Anheften") as any;
  expect(b).not.toBeUndefined();
  calls.length = 0;
  b.click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/pin")).toEqual({ m: "PUT", p: "/api/agents/w1:p2/pin", body: { pinned: true } });
  await w.happyDOM.abort(); w.close();
});

test("Nach Projekt: zuletzt aktives Projekt oben, egal welcher Status", async () => {
  const [a1, a2] = STATE.agents as any[], o1 = a1.lastActive, o2 = a2.lastActive, s1 = a1.status;
  a1.status = "idle"; a1.lastActive = Date.now(); a2.lastActive = Date.now() - 3600_000;
  try {
    let w = await boot(), d = w.document;
    (d.querySelector('[data-group="project"]') as any).click();
    await new Promise(r => setTimeout(r, 20));
    expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent)).toEqual(["smarthome", "idlegame"]);
    w.localStorage.removeItem("herdr:group");
    await w.happyDOM.abort(); w.close();
    a1.lastActive = Date.now() - 7200_000;
    w = await boot(); d = w.document;
    (d.querySelector('[data-group="project"]') as any).click();
    await new Promise(r => setTimeout(r, 20));
    expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent)).toEqual(["idlegame", "smarthome"]);
    w.localStorage.removeItem("herdr:group");
    await w.happyDOM.abort(); w.close();
  } finally { a1.lastActive = o1; a2.lastActive = o2; a1.status = s1; }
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

test("Neu gestarteter Agent ohne Nachrichten steht nach Projekt oben (Startzeit zählt)", async () => {
  const [a1, a2] = STATE.agents as any[], o1 = a1.lastActive, o2 = a2.lastActive, s2 = a2.since;
  a1.lastActive = Date.now() - 60_000; a2.lastActive = null; a2.since = Date.now();
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('[data-group="project"]') as any).click();
    await new Promise(r => setTimeout(r, 20));
    expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(e => e.textContent)).toEqual(["idlegame", "smarthome"]);
    w.localStorage.removeItem("herdr:group");
    await w.happyDOM.abort(); w.close();
  } finally { a1.lastActive = o1; a2.lastActive = o2; a2.since = s2; }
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

test("Schlafende Agents stehen gestrichelt in der normalen Liste, nach letzter Nachricht sortiert; Tippen weckt und öffnet", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER, { ...SLEEPER, sessionId: "s8", title: "Ganz neu", lastActive: Date.now() + 1000 }] } });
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
  // Nach Projekt gruppiert: auch dort, in der eigenen Projektgruppe
  (d.querySelector('[data-group="project"]') as any).click();
  expect([...d.querySelectorAll("#listBody .proj-h .pname")].map(x => x.textContent)).toContain("alt");
  expect(d.querySelector('#listBody [data-wake="s9"]')).not.toBeNull();
  (d.querySelector('[data-group="status"]') as any).click();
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

test("Nadel auf der Karte heftet an und ab, ohne den Chat zu öffnen; bei Schlafenden über die Sitzung", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-pin-agent="w1:p2"] svg') as any).dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  // Sofort umgeschaltet (der Testserver liefert danach wieder den alten Zustand)
  expect(d.querySelector('[data-pin-agent="w1:p2"]')!.getAttribute("aria-pressed")).toBe("true");
  expect(d.querySelector("#listBody .section-h")!.textContent).toContain("Angeheftet");
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/pin")).toEqual({ m: "PUT", p: "/api/agents/w1:p2/pin", body: { pinned: true } });
  expect(w.location.hash).not.toBe("#agent-w1-p2");   // Chat nicht geöffnet
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-pin-session="s9"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/sessions/s9/pin")?.body).toEqual({ pinned: true });
  expect(calls.some(c => c.p.endsWith("/wake"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Nadel: Lösen zeigt Rückgängig, Rückgängig heftet wieder an; Anheften zeigt nichts", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, pinned: true } : a) } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-pin-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/pin")?.body).toEqual({ pinned: false });
  expect((d.getElementById("undo") as any).hidden).toBe(false);
  expect(d.getElementById("undoText")!.textContent).toContain("nicht mehr angeheftet");
  calls.length = 0;
  (d.getElementById("undoBtn") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/pin")?.body).toEqual({ pinned: true });
  expect((d.getElementById("undo") as any).hidden).toBe(true);
  // Anheften braucht kein Rückgängig
  FakeWS.last!.push({ type: "state", data: STATE });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-pin-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 20));
  expect((d.getElementById("undo") as any).hidden).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Schlafende: Entfernen fragt nach und schickt DELETE, ohne aufzuwecken", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector('[data-forget="s9"]') as any).click();
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Entfernen") as any;
  b.click();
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
  const b = [...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Schlafen") as any;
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
  expect(FakeWS.count).toBe(1);
  const cur = FakeWS.last!;
  await tick(1200);
  expect(FakeWS.count).toBe(1);
  expect(FakeWS.last).toBe(cur);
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
  expect(calls.some(c => c.p === "/api/agents/w1:p2/feed")).toBe(true);
  expect(calls.some(c => c.p === "/api/activity")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Listenkarten: keine Knöpfe im Knopf, Nadel und Freigabe sind echte Knöpfe, Fokus bleibt beim Neuzeichnen", async () => {
  const w = await boot();
  const d = w.document;
  expect(d.querySelectorAll("#listBody button button, #listBody button [role=button]").length).toBe(0);
  expect(d.querySelector("#listBody [data-pin-agent]")!.tagName).toBe("BUTTON");
  expect(d.querySelector("#listBody [data-approve]")!.tagName).toBe("BUTTON");
  const pin = d.querySelector('#listBody [data-pin-agent="w1:p2"]') as any;
  pin.focus();
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, lastActive: Date.now() })) } });
  await tick(30);
  expect((d.activeElement as any).getAttribute("data-pin-agent")).toBe("w1:p2");
  // Die Karte hat sich nicht geändert: sie wird nicht neu gebaut, der Knopf bleibt dasselbe Element
  expect(d.activeElement === pin).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Festes Feld über der Liste: wartende und arbeitende Agents getrennt, Antippen öffnet den Agent, Karte bekommt die Kante", async () => {
  const w = await boot(); const d = w.document;
  const live = d.getElementById("liveBar") as any;
  const box = (st: string) => live.querySelector(".live-box." + st) as any;
  const ids = (st: string) => ([...box(st).querySelectorAll(".live-row")] as any[]).map(r => r.dataset.live);
  expect(live.hidden).toBe(false);
  // Zwei Felder, oben wer auf dich wartet
  expect(([...live.querySelectorAll(".live-box")] as any[]).map(b => b.className)).toEqual(["live-box blocked", "live-box working"]);
  expect(box("blocked").querySelector(".live-h").textContent).toBe("Wartet auf dich1");
  expect(ids("blocked")).toEqual(["w1:p1"]);
  expect(box("working").querySelector(".live-n").textContent).toBe("1");
  expect(ids("working")).toEqual(["w1:p2"]);
  expect(box("working").querySelector(".live-t").textContent).toBe("Prio 1");
  expect(box("working").querySelector(".live-p").textContent).toBe("idlegame");
  // Nur die arbeitende Karte trägt die Kante
  expect(d.querySelector('.card[data-card="w1:p2"]')!.classList.contains("is-working")).toBe(true);
  expect(d.querySelector('.card[data-card="w1:p1"]')!.classList.contains("is-working")).toBe(false);
  // Mit gesetztem Filter steht dasselbe schon in der Liste: das Feld dazu entfällt, das andere bleibt
  (d.querySelector('#counts [data-filter="working"]') as any).click();
  await tick(40);
  expect(box("working")).toBeNull();
  expect(box("blocked")).not.toBeNull();
  (d.querySelector('#counts [data-filter="working"]') as any).click();
  await tick(40);
  expect(box("working")).not.toBeNull();
  // Mehr als hineinpasst: der Rest über den Filter, wer am längsten läuft oder wartet, steht oben
  const many = (st: string, n: number) => Array.from({ length: n }, (_, i) => ({ ...STATE.agents[1], id: "w1:" + st + i, title: st + " " + i, status: st, since: 1000 + i, dialog: st === "blocked" ? STATE.agents[0].dialog : null }));
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [...many("working", 8), ...many("blocked", 5)] } });
  await tick(60);
  expect(ids("working").length).toBe(6);
  expect(box("working").querySelector(".live-n").textContent).toBe("8");
  expect(box("working").querySelector(".live-more").textContent).toBe("2 weitere Agents arbeiten");
  expect(box("working").querySelector(".live-t").textContent).toBe("working 0");
  expect(ids("blocked").length).toBe(4);
  expect(box("blocked").querySelector(".live-more").textContent).toBe("1 weiterer Agent wartet");
  expect(box("blocked").querySelector(".live-more").dataset.filter).toBe("blocked");
  FakeWS.last!.push({ type: "state", data: STATE });
  await tick(60);
  (box("blocked").querySelector(".live-row") as any).click();
  await tick(100);
  expect(d.querySelector("#p-main .dhead")!.textContent).toContain("Firmware-Update");
  // Niemand wartet oder arbeitet: kein leeres Feld
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [{ ...STATE.agents[1], status: "idle" }] } });
  await tick(60);
  expect(live.hidden).toBe(true);
  await w.happyDOM.abort(); w.close();
});
