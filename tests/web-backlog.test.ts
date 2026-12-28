// Web-Oberfläche: Aufgaben-Backlog. Server-Attrappe und Hilfen in helpers/web.ts, die Backlog-API spielt dieser Test selbst.
import { test, expect, beforeEach, afterAll } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

let items: any[] = [];
const reset = () => {
  items = [
    { id: "b1", text: "Login mit **Passkeys** bauen\nzweite Zeile", project: "idlegame", kind: "claude", created: Date.now() - 86400_000, done: null, started: null },
    { id: "b2", text: "Doku aufräumen", project: "", kind: "", created: Date.now(), done: null, started: null, by: "smarthome" },
    { id: "b3", text: "Alte Idee", project: "", kind: "", created: Date.now(), done: Date.now(), started: null },
  ];
};
beforeEach(() => {
  reset();
  fake.backlog = (m: string, p: string, body: any) => {
    const id = p.split("/")[3];
    if (m === "GET") return { items };
    if (m === "POST" && p === "/api/backlog") { const it = { id: "n" + items.length, created: Date.now(), done: null, started: null, ...body }; items.unshift(it); return { item: it }; }
    if (p === "/api/backlog/order") { items = body.ids.map((i: string) => items.find(x => x.id === i)); return { items }; }
    if (p === "/api/backlog/restore") { items.splice(body.index, 0, body.item); return { item: body.item }; }
    if (m === "PUT") { const x = items.find(y => y.id === id); if (body.done !== undefined) x.done = body.done ? Date.now() : null; if (body.started) x.started = { pane: body.started.pane, at: Date.now() }; for (const k of ["text", "project", "kind"]) if (body[k] !== undefined) x[k] = body[k]; return { item: x }; }
    if (m === "DELETE") { const index = items.findIndex(y => y.id === id); const [item] = items.splice(index, 1); return { item, index }; }
    return {};
  };
});
afterAll(() => { fake.backlog = null; });

const openBacklog = async (d: any) => {
  d.querySelector('.tabbar [data-tab="jobs"]').click();
  (await until(() => d.querySelector('#p-main [data-tab="backlog"]'))).click();
  return until(() => d.querySelector(".blcard"));
};

test("Backlog: Reiter bei Aufträge mit Zähler, Karten mit Markdown, erledigte eingeklappt", async () => {
  const w = await boot();
  const d = w.document;
  // Zwei offene, nicht gestartete Ideen
  await openBacklog(d);
  expect(d.querySelector("#p-main [data-bl-badge]")!.textContent).toBe("2");
  // Eigene Knöpfe hat das Backlog in den Leisten nicht, dort ist Aufträge markiert
  expect(d.querySelector('.tabbar [data-tab="backlog"], #rail [data-tab="backlog"]')).toBeNull();
  expect((d.querySelector('.tabbar [aria-current="page"]') as any).dataset.tab).toBe("jobs");
  const cards = [...d.querySelectorAll("#blList .blcard")];
  expect(cards.length).toBe(2);
  expect(cards[0].querySelector(".bltext")!.innerHTML).toContain("<strong>Passkeys</strong>");
  expect(cards[0].querySelector(".jmeta")!.textContent).toContain("idlegame");
  expect(cards[1].querySelector(".jmeta")!.textContent).toContain("von smarthome");
  // Erledigte: eingeklappt mit Anzahl
  const done = d.querySelector("details.bldone") as any;
  expect(done.open).toBe(false);
  expect(done.querySelector("summary").textContent).toBe("Erledigt (1)");
  // Erste Karte kann nicht weiter hoch, letzte nicht weiter runter
  expect((cards[0].querySelector("[data-bl-up]") as any).disabled).toBe(true);
  expect((cards[1].querySelector("[data-bl-down]") as any).disabled).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Backlog: anlegen, abhaken, sortieren, löschen mit Rückgängig, Live-Update", async () => {
  const w = await boot();
  const d = w.document;
  await openBacklog(d);
  (d.querySelector("[data-bl-new]") as any).click();
  let ta = await until(() => d.getElementById("blText") as any);
  // Versehentlich geschlossen: der angefangene Text ist beim nächsten Öffnen wieder da
  ta.value = "Neue Idee"; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true }));
  (d.querySelector("#sheetHost [data-close-btn]") as any).click();
  await until(() => !d.getElementById("blText"));
  (d.querySelector("[data-bl-new]") as any).click();
  ta = await until(() => d.getElementById("blText") as any);
  expect(ta.value).toBe("Neue Idee");
  ta.value = "Neue Idee\nmit Zeile";
  (d.getElementById("blProj") as any).value = "smarthome";
  calls.length = 0;
  (d.querySelector("[data-bl-save]") as any).click();
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/backlog"));
  expect(calls.find(c => c.p === "/api/backlog" && c.m === "POST")!.body).toEqual({ text: "Neue Idee\nmit Zeile", project: "smarthome", kind: "" });
  await until(() => !d.querySelector("#sheetHost .bledit"));
  expect(d.querySelectorAll("#blList .blcard").length).toBe(3);
  expect(w.localStorage.getItem("herdr:blDraft")).toBe('""');
  // Abhaken
  (d.querySelector('#blList [data-bl-done="b1"]') as any).click();
  await until(() => calls.find(c => c.m === "PUT" && c.p === "/api/backlog/b1"));
  expect(calls.find(c => c.p === "/api/backlog/b1")!.body).toEqual({ done: true });
  expect(d.querySelector("details.bldone summary")!.textContent).toBe("Erledigt (2)");
  // Nach unten: neue Reihenfolge geht an den Server
  calls.length = 0;
  (d.querySelector('[data-bl-down="n3"]') as any).click();
  const ord = await until(() => calls.find(c => c.p === "/api/backlog/order"));
  expect(ord.body.ids.slice(0, 2)).toEqual(["b2", "n3"]);
  expect([...d.querySelectorAll("#blList .blcard")].map((c: any) => c.dataset.blId)).toEqual(["b2", "n3"]);
  // Löschen mit Rückgängig
  calls.length = 0;
  (d.querySelector('[data-bl-del="b2"]') as any).click();
  await until(() => !d.querySelector('#blList [data-bl-id="b2"]'));
  expect(d.getElementById("undoText")!.textContent).toBe("Idee gelöscht");
  (d.getElementById("undoBtn") as any).click();
  const rs = await until(() => calls.find(c => c.p === "/api/backlog/restore"));
  expect(rs.body).toMatchObject({ index: 0, item: { id: "b2" } });
  await until(() => d.querySelector('#blList [data-bl-id="b2"]'));
  // Ein anderes Gerät ändert etwas: Nachricht über den WebSocket lädt neu
  items.unshift({ id: "x9", text: "Vom Handy", project: "", kind: "", created: Date.now(), done: null, started: null });
  FakeWS.last!.push({ type: "backlog" });
  await until(() => d.querySelector('#blList [data-bl-id="x9"]'));
  await w.happyDOM.abort(); w.close();
});

test("Backlog: Starten öffnet Neuer Agent vorausgefüllt und verknüpft den Eintrag mit dem Agent", async () => {
  const w = await boot();
  const d = w.document;
  await openBacklog(d);
  (d.querySelector('[data-bl-start="b1"]') as any).click();
  const nt = await until(() => d.getElementById("nt") as any);
  expect(nt.value).toBe("Login mit **Passkeys** bauen\nzweite Zeile");
  expect((d.getElementById("np") as any).value).toBe("idlegame");
  expect(d.querySelector('#kindChips [aria-pressed="true"]')!.getAttribute("data-kind")).toBe("claude");
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  const put = await until(() => calls.find(c => c.m === "PUT" && c.p === "/api/backlog/b1"));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body.prompt).toBe("Login mit **Passkeys** bauen\nzweite Zeile");
  expect(put.body).toEqual({ started: { pane: "w1:p9" } });
  // Gestartet: Zähler sinkt, Karte zeigt den Weg zum Agent
  await until(() => d.querySelector("#p-main [data-bl-badge]")!.textContent === "1");
  // Ein normaler neuer Agent danach verknüpft nichts
  (d.querySelector("[data-new]") as any).click();
  await until(() => d.getElementById("nt"));
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents"));
  await tick(50);
  await eventually(() => expect(calls.some(c => c.p.startsWith("/api/backlog/") && c.m === "PUT")).toBe(false));
  await w.happyDOM.abort(); w.close();
});

test("Backlog: Gestartet führt zum Agent, Agent-Art beim Bearbeiten wählbar", async () => {
  items[0].started = { pane: "w1:p2", at: Date.now() };
  const w = await boot();
  const d = w.document;
  await openBacklog(d);
  const go = d.querySelector('[data-bl-goto="b1"]') as any;
  expect(go.textContent).toContain("Prio 1");
  go.click();
  await until(() => d.querySelector(".composer"));
  await openBacklog(d);
  (d.querySelector('button[data-bl-edit="b2"]') as any).click();
  await until(() => d.querySelector("[data-blkind]"));
  expect([...d.querySelectorAll("[data-blkind]")].map((c: any) => c.dataset.blkind)).toEqual(["", "claude", "codex", "agy", "opencode"]);
  (d.querySelector('[data-blkind="codex"]') as any).click();
  calls.length = 0;
  (d.querySelector("[data-bl-save]") as any).click();
  const put = await until(() => calls.find(c => c.m === "PUT" && c.p === "/api/backlog/b2"));
  expect(put.body).toEqual({ text: "Doku aufräumen", project: "", kind: "codex" });
  await w.happyDOM.abort(); w.close();
});

test("Backlog: Ziehen am Griff sortiert um", async () => {
  const w = await boot();
  const d = w.document;
  await openBacklog(d);
  const grip = d.querySelector('[data-bl-grip="b1"]') as any;
  const ev = (type: string, y: number) => new (w as any).PointerEvent(type, { bubbles: true, cancelable: true, clientY: y, pointerId: 1 });
  grip.dispatchEvent(ev("pointerdown", 0));
  // Ohne Layout (happy-dom) liegen alle Karten bei 0: weit unten heißt ans Ende
  d.dispatchEvent(ev("pointermove", 500));
  calls.length = 0;
  d.dispatchEvent(ev("pointerup", 500));
  const ord = await until(() => calls.find(c => c.p === "/api/backlog/order"));
  expect(ord.body.ids).toEqual(["b2", "b1", "b3"]);
  await w.happyDOM.abort(); w.close();
});

test("Teilen-Menü und Kurzbefehl #idea landen im Backlog", async () => {
  let w = await boot(undefined, "/?share=abc");
  let d = w.document;
  const b = await until(() => d.querySelector("[data-share-backlog]") as any);
  b.click();
  const ta = await until(() => d.getElementById("blText") as any);
  expect(ta.value).toBe("Schau dir das an\nhttps://example.org/x\n\n- /home/alex/bilder/herdr-app-1.png\n- /home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/plan.pdf");
  expect(d.querySelector('#p-main [data-bl-new]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
  w = await boot(undefined, "/#idea");
  d = w.document;
  await until(() => d.getElementById("blText"));
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Neue Idee");
  await w.happyDOM.abort(); w.close();
});

test("Backlog: Diktieren zeigt Pegel neben dem Knopf und warnt nach 3 s Stille", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await tick(20);
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
  (w as any).MediaRecorder = class {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; ondataavailable: any; onstop: any;
    start() {}
    stop() { setTimeout(() => this.onstop?.(), 0); }
  };
  let level = 0, closed = false;
  (w as any).AudioContext = class {
    state = "running";
    createAnalyser() { return { fftSize: 0, getFloatTimeDomainData(b: Float32Array) { b.fill(level); } }; }
    createMediaStreamSource() { return { connect() {} }; }
    close() { closed = true; }
  };
  await openBacklog(d);
  (d.querySelector("[data-bl-new]") as any).click();
  const mic = await until(() => d.querySelector('[data-dictate="blText"]') as any);
  mic.click();
  const box = () => d.querySelector(".dictrow") as any;
  await until(() => box().querySelector(".vu"));
  expect(box().querySelectorAll(".vu i").length).toBe(18);
  expect(box().querySelector(".vuhint")).toBeNull();
  await tick(3100);
  await eventually(() => {
    expect(box().classList.contains("vumute")).toBe(true);
    expect(box().querySelector(".vuhint")!.textContent).toBe("Kein Ton vom Mikrofon");
  });
  level = 0.1;
  await tick(200);
  await eventually(() => {
    expect(box().querySelector(".vuhint")).toBeNull();
    expect(mic.title).toBe("Stopp");
  });
  (d.querySelector('[data-dictate="blText"]') as any).click();
  await tick(100);
  await eventually(() => {
    expect(box().querySelector(".vu")).toBeNull();
    expect(closed).toBe(true);
  });
  await w.happyDOM.abort(); w.close();
});
