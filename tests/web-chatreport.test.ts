// Web-Oberfläche: Fehler zu einem Chat melden über die Inbox. Prüfung (Turnstile) als iframe der Inbox, Token per
// postMessage nur von dort, nach Erfolg nur die Nummer. Server-Attrappe in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, srv, STATE, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

const LOCAL = "/state/reports/2026-12-08-aaaaaa";
async function zurVorschau(inbox: string) {
  const w: any = await boot();
  FakeWS.last!.push({ type: "state", data: { ...STATE, inboxOrigin: inbox } });
  await tick(20);
  await w.HerdrApp.chatReportOpen("w1:p1");
  const d = w.document;
  d.getElementById("crTitle").value = "Login hängt";
  d.getElementById("crText").value = "Nach dem Umbau hängt der Login.";
  d.querySelector("[data-cr-preview]").click();
  for (let i = 0; i < 50 && !d.querySelector("[data-cr-send]"); i++) await tick(10);
  return w;
}
const frame = (w: any) => w.document.querySelector(".cr-check iframe");
const sendBtn = (w: any) => w.document.querySelector("[data-cr-send]");
const melde = (w: any, data: any, origin: string, source: any) => w.dispatchEvent(new w.MessageEvent("message", { data, origin, source }));

test("Chat melden: Prüfung der Inbox als iframe, Token nur von dort, nach Erfolg nur die Nummer", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await zurVorschau(inbox);
  const d = w.document;
  expect(frame(w).getAttribute("src")).toBe(inbox + "/pruefen");
  expect(d.querySelector(".cr .rp-body").textContent).toBe("Zusammenfassung des Berichts");
  expect(sendBtn(w).disabled).toBe(true);
  // Fremde Herkunft oder fremdes Fenster: nichts passiert
  melde(w, { typ: "herdr-inbox-turnstile", token: "boese" }, "http://127.0.0.1:" + srv.port, frame(w).contentWindow);
  melde(w, { typ: "herdr-inbox-turnstile", token: "boese" }, inbox, w);
  expect(sendBtn(w).disabled).toBe(true);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, frame(w).contentWindow);
  expect(sendBtn(w).disabled).toBe(false);
  // Abgelaufen: Knopf wieder aus, neues Token macht ihn an
  melde(w, { typ: "herdr-inbox-turnstile-abgelaufen" }, inbox, frame(w).contentWindow);
  expect(sendBtn(w).disabled).toBe(true);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, frame(w).contentWindow);
  calls.length = 0;
  sendBtn(w).click();
  await tick(50);
  await eventually(() => expect(calls.find(c => c.p === "/api/report/chat")!.body).toEqual({ id: "2026-12-08-aaaaaa", turnstile: "tok1" }));
  const t = d.querySelector(".cr").textContent;
  expect(t).toContain("Bericht 2026-12-08-8e8f19 ist eingegangen");
  expect(d.querySelector(".cr a[href]")).toBeNull();
  expect(frame(w)).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Chat melden: Captcha abgelaufen (403), neue Prüfung im neuen iframe, dann mit neuem Token erneut ohne neue Vorschau", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await zurVorschau(inbox);
  const d = w.document;
  const f1 = frame(w);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, f1.contentWindow);
  fake.CR_SEND = [{ id: "2026-12-08-aaaaaa", local: LOCAL, gesendet: false, fehler: "Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen.", captcha: true },
    { id: "2026-12-08-aaaaaa", local: LOCAL, nummer: "2026-12-08-0f0f0f" }];
  calls.length = 0;
  sendBtn(w).click();
  await tick(50);
  await eventually(() => expect(d.querySelector(".cr-status").textContent).toBe("Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen."));
  // Token gilt nur einmal: neues iframe, Knopf aus, bis das neue Token da ist
  const f2 = frame(w);
  expect(f2).not.toBe(f1);
  expect(f2.getAttribute("src")).toBe(inbox + "/pruefen");
  expect(sendBtn(w).disabled).toBe(true);
  expect(sendBtn(w).textContent).toBe("Erneut senden");
  melde(w, { typ: "herdr-inbox-turnstile", token: "alt" }, inbox, f1.contentWindow);   // altes Fenster zählt nicht mehr
  expect(sendBtn(w).disabled).toBe(true);
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok2" }, inbox, f2.contentWindow);
  sendBtn(w).click();
  await tick(50);
  await eventually(() => {
    expect(calls.filter(c => c.p.startsWith("/api/agents/") && c.p.endsWith("/report/preview"))).toHaveLength(0);
    expect(calls.find(c => c.p === "/api/report/chat/retry")!.body).toEqual({ id: "2026-12-08-aaaaaa", turnstile: "tok2" });
    expect(d.querySelector(".cr").textContent).toContain("Bericht 2026-12-08-0f0f0f ist eingegangen");
  });
  await w.happyDOM.abort(); w.close();
});

test("Chat melden: Inbox nicht erreichbar, Bericht liegt lokal, Erneut senden", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await zurVorschau(inbox);
  const d = w.document;
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, frame(w).contentWindow);
  fake.CR_SEND = [{ id: "2026-12-08-aaaaaa", local: LOCAL, gesendet: false, fehler: "Dienst gerade nicht erreichbar, bitte später erneut senden." }];
  sendBtn(w).click();
  await tick(50);
  const s = d.querySelector(".cr-status").textContent;
  expect(s).toContain("Nicht gesendet, liegt lokal");
  expect(s).toContain(LOCAL);
  expect(s).toContain("Dienst gerade nicht erreichbar, bitte später erneut senden.");
  expect(sendBtn(w).textContent).toBe("Erneut senden");
  await w.happyDOM.abort(); w.close();
});

test("Chat melden: Inbox abgeschaltet, kein iframe, nur lokal speichern", async () => {
  const w = await zurVorschau("");
  const d = w.document;
  expect(frame(w)).toBeNull();
  expect(d.querySelector(".cr").textContent).toContain("Einreichen ist abgeschaltet");
  expect(sendBtn(w).disabled).toBe(false);
  expect(sendBtn(w).textContent).toBe("Auf dem Server speichern");
  fake.CR_SEND = [{ id: "2026-12-08-aaaaaa", local: LOCAL, gesendet: false, fehler: "Einreichen ist abgeschaltet", aus: true }];
  calls.length = 0;
  sendBtn(w).click();
  await tick(50);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/report/chat")!.body).toEqual({ id: "2026-12-08-aaaaaa", turnstile: "" });
    expect(d.querySelector(".cr").textContent).toContain(LOCAL);
  });
  await w.happyDOM.abort(); w.close();
});

test("Chat melden: nach Fehlschlag zurück und neue Vorschau, dann geht Senden normal an /api/report/chat mit der neuen id", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await zurVorschau(inbox);
  const d = w.document;
  expect(frame(w).getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, frame(w).contentWindow);
  fake.CR_SEND = [{ id: "2026-12-08-aaaaaa", local: LOCAL, gesendet: false, fehler: "Dienst gerade nicht erreichbar, bitte später erneut senden." }];
  sendBtn(w).click();
  await tick(50);
  await eventually(() => expect(sendBtn(w).textContent).toBe("Erneut senden"));
  d.querySelector("[data-cr-edit]").click();
  fake.CR_ID = "2026-12-08-bbbbbb";
  d.querySelector("[data-cr-preview]").click();
  for (let i = 0; i < 50 && !d.querySelector("[data-cr-send]"); i++) await tick(10);
  fake.CR_ID = undefined;
  expect(d.querySelector(".cr-status").textContent).toBe("");
  expect(sendBtn(w).textContent).toBe("Jetzt melden");
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok2" }, inbox, frame(w).contentWindow);
  calls.length = 0;
  sendBtn(w).click();
  await tick(50);
  await eventually(() => {
    expect(calls.find(c => c.p.startsWith("/api/report/chat"))).toEqual({ m: "POST", p: "/api/report/chat", body: { id: "2026-12-08-bbbbbb", turnstile: "tok2" } });
    expect(d.querySelector(".cr").textContent).toContain("ist eingegangen");
  });
  await w.happyDOM.abort(); w.close();
});

test("Chat melden: Fehler, bevor der Server das Paket gespeichert hat, nächster Versuch wieder an /api/report/chat", async () => {
  const inbox = "http://localhost:" + srv.port;
  const w = await zurVorschau(inbox);
  const d = w.document;
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok1" }, inbox, frame(w).contentWindow);
  fake.CR_SEND = [{ __status: 502, error: "Server nicht erreichbar" }];
  sendBtn(w).click();
  await tick(50);
  await eventually(() => expect(d.querySelector(".cr-status").textContent).toContain("Server nicht erreichbar"));
  melde(w, { typ: "herdr-inbox-turnstile", token: "tok2" }, inbox, frame(w).contentWindow);
  calls.length = 0;
  sendBtn(w).click();
  await tick(50);
  await eventually(() => {
    expect(calls.filter(c => c.p.startsWith("/api/report/chat")).map(c => c.p)).toEqual(["/api/report/chat"]);
    expect(d.querySelector(".cr").textContent).toContain("ist eingegangen");
  });
  await w.happyDOM.abort(); w.close();
});

test("Chat melden: Vorschau markiert gekürzte und nur lokal bleibende Dateien", async () => {
  fake.CR_FILES = [{ path: "chat.md", size: "5.0 MB", mark: "gekürzt" }, { path: "ansicht.html", size: "4.5 MB", mark: "nur lokal" }, { path: "meta.json", size: "1 KB" }];
  const w = await zurVorschau("http://localhost:" + srv.port);
  fake.CR_FILES = undefined;
  const li = [...w.document.querySelectorAll(".cr-files li")].map((x: any) => x.textContent);
  expect(li[0]).toContain("gekürzt");
  expect(li[1]).toContain("nur lokal");
  expect(li[2]).not.toMatch(/gekürzt|nur lokal/);
  await w.happyDOM.abort(); w.close();
});
