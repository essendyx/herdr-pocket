// Web-Oberfläche: sparsames Neuzeichnen (Liste und Chat). Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, fake, FakeWS, STATE, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

// 40 Agents, jeder in eigenem Ordner (also mit eigener Karte), der zweite ist im Chat offen
const AGENTS = Array.from({ length: 40 }, (_, i) => ({
  ...STATE.agents[1], id: "w1:p" + (i + 1), tab: "w1:t" + (i + 1), project: "proj" + (i % 10), cwd: "/home/alex/src/proj" + (i % 10) + "-" + i,
  title: "Aufgabe " + (i + 1), status: i % 4 === 0 ? "working" : "idle", sessionId: "s" + (i + 1), since: 1_700_000_000_000 + i, lastActive: 1_700_000_000_000 + i * 1000, dialog: null, plan: [], queue: [],
}));
const BIG = { ...STATE, agents: AGENTS };
// Langer Chat: 600 Einträge im Wechsel Frage, Antwort, Werkzeug
const FEED = Array.from({ length: 600 }, (_, i) => i % 3 === 0 ? { t: "user", v: "Frage " + i }
  : i % 3 === 1 ? { t: "text", v: "Antwort " + i + " mit **fett** und `code`" } : { t: "tool", k: "Bash", a: "ls " + i, s: "ok" });

const withStatus = (id: string, status: string) => ({ ...BIG, agents: BIG.agents.map(a => a.id === id ? { ...a, status, lastActive: a.lastActive + 1 } : a) });

// Zählt Knoten, die in einem Durchgang eingefügt (samt Inhalt) und entfernt werden
function counter(w: any) {
  let removed = 0, chars = 0;
  const added = new Set<any>();
  const size = (n: any): number => { let k = 1; for (let c = n.firstChild; c; c = c.nextSibling) k += size(c); return k; };
  const mo = new w.MutationObserver((list: any[]) => {
    for (const m of list) {
      if (m.type === "childList") { m.addedNodes.forEach((n: any) => added.add(n)); m.removedNodes.forEach((n: any) => { if (!added.delete(n)) removed += size(n); }); }
      else if (m.type === "characterData") chars++;
    }
  });
  mo.observe(w.document.body, { childList: true, subtree: true, characterData: true });
  // Eingefügt: nur die obersten neuen Knoten samt Inhalt, die noch im Dokument stehen
  const inAdded = (n: any) => { for (let p = n.parentNode; p; p = p.parentNode) if (added.has(p)) return true; return false; };
  return {
    take: async () => {
      await tick(5);
      let a = 0;
      for (const n of added) if (n.isConnected && !inAdded(n)) a += size(n);
      const r = { added: a, removed, chars }; added.clear(); removed = chars = 0; return r;
    },
    stop: () => mo.disconnect(),
  };
}

async function bigApp() {
  fake.quickFeed = FEED;
  const w = await boot();
  FakeWS.last!.push({ type: "state", data: BIG });
  await tick(20);
  (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(150);
  return w;
}

test.skipIf(!process.env.RENDER_PERF)("Messung: Neuzeichnen bei 40 Agents und 600 Chat-Einträgen", async () => {
  try {
    const w = await bigApp();
    const H = (w as any).HerdrApp;
    expect(w.document.querySelectorAll("#listBody .card").length).toBe(40);
    expect(w.document.querySelectorAll(".feed > *").length).toBeGreaterThan(300);
    const c = counter(w);
    await c.take();
    const N = 20;
    const time = (fn: () => void) => { const t0 = performance.now(); for (let i = 0; i < N; i++) fn(); return (performance.now() - t0) / N; };
    const out: Record<string, any> = {};
    // renderAll ohne Änderung
    out.renderAll = { ms: time(() => H.renderAll()) };
    await c.take();
    H.renderAll(); out.renderAll1 = await c.take();
    // WebSocket: ein anderer Agent ändert seinen Status
    let k = 0;
    out.wsOther = { ms: time(() => FakeWS.last!.push({ type: "state", data: withStatus("w1:p7", k++ % 2 ? "working" : "done") })) };
    await tick(100); await c.take();
    FakeWS.last!.push({ type: "state", data: withStatus("w1:p7", "blocked") }); out.wsOther1 = await c.take();
    // WebSocket: der offene Agent ändert seinen Status (Liste und Hauptbereich)
    out.wsOpen = { ms: time(() => FakeWS.last!.push({ type: "state", data: withStatus("w1:p2", k++ % 2 ? "working" : "done") })) };
    await tick(100); await c.take();
    FakeWS.last!.push({ type: "state", data: withStatus("w1:p2", "idle") }); out.wsOpen1 = await c.take();
    // Neuer Eintrag im Chat
    const f = H.feeds["w1:p2"];
    out.feedAppend = { ms: time(() => { f.feed = f.feed.concat([{ t: "text", v: "neu " + k++ }]); H.renderMain(); }) };
    await c.take();
    f.feed = f.feed.concat([{ t: "text", v: "noch eins" }]); H.renderMain(); out.feedAppend1 = await c.take();
    c.stop();
    console.log("RENDER_PERF " + JSON.stringify(out, (_, v) => typeof v === "number" ? Math.round(v * 10) / 10 : v, 1));
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
}, 120_000);

test("Liste: unveränderte Karten bleiben dieselben Elemente, nur die geänderte wird angepasst", async () => {
  try {
    const w = await bigApp();
    const d = w.document;
    const card = (id: string) => d.querySelector(`#listBody [data-card="${id}"]`) as any;
    const before = new Map([...d.querySelectorAll("#listBody [data-card]")].map((c: any) => [c.dataset.card, c]));
    expect(before.size).toBe(40);
    const c = counter(w); await c.take();
    // w1:p7 wartet jetzt: neuer Abschnitt oben, die Karte zieht um, alle anderen bleiben stehen
    FakeWS.last!.push({ type: "state", data: withStatus("w1:p7", "blocked") });
    await tick(20);
    const r = await c.take();
    let same = 0;
    for (const [id, el] of before) if (card(id) === el) same++;
    expect(same).toBe(39);
    expect(card("w1:p7").closest(".list").dataset.k).toBe("l-need");
    expect(card("w1:p7").querySelector(".dot")!.className).toBe("dot blocked");
    // Vorher wurde die ganze Liste ersetzt (rund 800 Knoten), jetzt nur der neue Abschnitt mit der Karte
    expect(r.removed).toBeLessThan(80);
    // Zurück: die Karte wird wieder angepasst, der Rest bleibt
    const p1 = card("w1:p1");
    FakeWS.last!.push({ type: "state", data: BIG });
    await tick(20);
    await eventually(() => expect(card("w1:p1") === p1).toBe(true));
    expect(d.querySelector('#listBody [data-k="l-blocked"]')).toBeNull();
    c.stop();
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
}, 60_000);

test("Chat: neue Einträge werden angehängt, alte Einträge und das Eingabefeld bleiben dieselben Elemente", async () => {
  try {
    const w = await bigApp();
    const d = w.document;
    const H = (w as any).HerdrApp;
    const items = [...d.querySelectorAll(".feed > *")];
    const ta = d.getElementById("msg");
    const feed = d.querySelector(".feed");
    const c = counter(w); await c.take();
    // Neu zeichnen ohne Änderung: nichts wird angefasst
    H.renderMain();
    const r0 = await c.take();
    expect(r0.added + r0.removed).toBe(0);
    // Neuer Eintrag: hinten angehängt
    const f = H.feeds["w1:p2"];
    f.feed = f.feed.concat([{ t: "text", v: "Ganz neu" }]);
    H.renderMain();
    const r = await c.take();
    const now = [...d.querySelectorAll(".feed > *")];
    expect(d.querySelector(".feed") === feed).toBe(true);
    expect(d.getElementById("msg") === ta).toBe(true);
    expect(now.slice(0, items.length).every((el, i) => el === items[i])).toBe(true);
    expect(now[now.length - 1].textContent).toContain("Ganz neu");
    expect(r.removed).toBeLessThan(20);
    c.stop();
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
}, 60_000);

test("Englisch: geänderte Karte wird übersetzt, unveränderte bleiben stehen", async () => {
  fake.LANG = "en";
  try {
    const w = await bigApp();
    const d = w.document;
    await tick(50);
    const p1 = d.querySelector('#listBody [data-card="w1:p1"]');
    expect(d.querySelector('#counts [data-filter="working"]')!.textContent).toContain("working");
    FakeWS.last!.push({ type: "state", data: withStatus("w1:p7", "blocked") });
    await tick(50);
    expect(d.querySelector('#listBody [data-card="w1:p1"]') === p1).toBe(true);
    expect(d.querySelector('#listBody [data-k="h-need"]')!.textContent).toContain("Needs you");
    expect(d.querySelector("#listBody")!.textContent).not.toContain("Braucht dich");
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; fake.quickFeed = null; }
}, 60_000);

test("Fehler beim Senden einer Ja/Nein-Antwort: Knöpfe werden wieder frei (stale vor dem Neuzeichnen)", async () => {
  fake.quickFeed = [{ t: "user", v: "mach" }, { t: "text", v: "Fertig. **Soll ich pushen?**" }];
  fake.blockSend = true;
  const ag = STATE.agents[1] as any, was = ag.status;
  ag.status = "idle";
  try {
    const w = await boot();
    (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    const btns = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    btns[0].click();
    expect(btns[1].disabled).toBe(true);
    await tick(100);
    const now = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    expect(now.map(b => b.textContent)).toEqual(["Ja", "Nein"]);
    expect(now.some(b => b.disabled)).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { ag.status = was; fake.quickFeed = null; fake.blockSend = false; }
});

test("morph: Schlüssel ordnen um, ohne Elemente neu zu bauen; geänderte Attribute und Texte werden angeglichen", async () => {
  const w = await boot();
  const d = w.document;
  const H = (w as any).HerdrApp;
  const box = d.createElement("div");
  d.body.appendChild(box);
  H.morph(box, '<p data-k="a">A</p><p data-k="b" class="x">B</p><span>frei</span>');
  const [a, b, s] = [...box.children];
  H.morph(box, '<p data-k="b" class="y">B2</p><p data-k="a">A</p><span>frei</span><i>neu</i>');
  const now = [...box.children];
  expect(now[0] === b && now[1] === a && now[2] === s).toBe(true);
  expect(b.className).toBe("y");
  expect(b.textContent).toBe("B2");
  expect(box.innerHTML).toBe('<p data-k="b" class="y">B2</p><p data-k="a">A</p><span>frei</span><i>neu</i>');
  // Von außen verändert und als stale markiert: beim nächsten Mal wieder auf den Stand der Quelle
  a.setAttribute("disabled", ""); a.textContent = "anders"; H.stale(a);
  H.morph(box, '<p data-k="b" class="y">B2</p><p data-k="a">A</p><span>frei</span><i>neu</i>');
  expect(box.children[1] === a).toBe(true);
  expect(a.outerHTML).toBe('<p data-k="a">A</p>');
  // Eingabefelder werden bei Änderung ersetzt, nicht angepasst
  H.morph(box, '<input data-k="i" value="1">');
  const inp = box.firstElementChild;
  H.morph(box, '<input data-k="i" value="2">');
  expect(box.firstElementChild === inp).toBe(false);
  await w.happyDOM.abort(); w.close();
});
