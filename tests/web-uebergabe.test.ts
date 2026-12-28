// Web-Oberfläche: Übergabe zwischen Agents. Seite „Offene Punkte“ (punkte.js) und der Schalter in den Einstellungen.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, eventually, fake, FakeWS, FEAT, openSettings, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const A = "0123456789ab", B = "0123456789ac", C = "0123456789ad";
const points = () => [
  { id: B, project: "app", kind: "todo", text: "Tests schreiben", created: 3, done: null, saved: false },
  { id: A, project: "app", kind: "user", text: "PR <b>ansehen</b>", created: 2, done: null, saved: true },
  { id: C, project: "shop", kind: "todo", text: "Kasse bauen", created: 1, done: null, saved: true }];
const avail = [{ kind: "claude", name: "Claude" }, { kind: "codex", name: "Codex" }];
const close = async (w: any) => { await w.happyDOM.abort(); w.close(); fake.HANDOVER = null; };

test("Einstellungen: nur Schalter und Anzahl, keine Liste; der Link führt zur Seite", async () => {
  fake.HANDOVER = { on: true, ready: true, points: points(), check: null };
  const w = await openSettings(), d = w.document;
  const group = () => d.getElementById("handoverGroup") as any;
  const link = await until(() => group().querySelector('[data-tab="points"]') as any);
  expect(link.textContent).toBe("3 offene Punkte ansehen");
  expect(group().textContent).not.toContain("Tests schreiben");
  expect(group().querySelectorAll(".row").length).toBe(1);
  const sw = () => d.querySelector('[data-sw="handover"]') as any;
  expect(sw().getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  sw().click();
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body.handover).toBe(false);
    expect(sw().getAttribute("aria-checked")).toBe("false");
  });
  sw().click();
  await eventually(() => expect(sw().getAttribute("aria-checked")).toBe("true"));
  (group().querySelector('[data-tab="points"]') as any).click();
  await until(() => d.querySelector(".ptpage"));
  expect((w as any).HerdrApp.state.tab).toBe("points");
  await close(w);
});

test("Einstellungen: ohne Recollect steht der Hinweis da", async () => {
  fake.HANDOVER = { on: true, ready: false, points: [] };
  const w = await openSettings(), d = w.document;
  await eventually(() => expect((d.getElementById("handoverGroup") as any).textContent).toMatch(/Recollect (fehlt|is missing)/));
  await close(w);
});

test("Seite: nach Projekt gruppiert, Wartendes zuerst, abhaken und zurückholen, Filter und Zuklappen", async () => {
  fake.HANDOVER = { on: true, ready: true, points: points(), check: { avail, preferred: "claude", job: null, results: {} } };
  const w = await boot(), d = w.document as any, H = (w as any).HerdrApp;
  // Am Rechner in der Symbolleiste, am Handy neben dem Namen
  expect(d.querySelectorAll('#rail [data-tab="points"], #p-list .topbar [data-tab="points"]').length).toBe(2);
  d.querySelector('#rail [data-tab="points"]').click();
  expect(H.state.tab).toBe("points");
  await until(() => d.querySelector(".ptrow"));
  const names = () => [...d.querySelectorAll(".ptgroup:not(.ptdone) .ptname")].map((e: any) => e.textContent);
  const texts = () => [...d.querySelectorAll(".ptgroup:not(.ptdone) .pttext")].map((e: any) => e.textContent);
  expect(names()).toEqual(["app", "shop"]);
  expect(texts()).toEqual(["PR <b>ansehen</b>", "Tests schreiben", "Kasse bauen"]);
  expect(d.querySelector(".pttext b")).toBeNull();
  d.querySelector('[data-pt-filter="user"]').click();
  expect(texts()).toEqual(["PR <b>ansehen</b>"]);
  d.querySelector('[data-pt-filter="all"]').click();
  d.querySelector('[data-pt-fold="app"]').click();
  expect(texts()).toEqual(["Kasse bauen"]);
  d.querySelector('[data-pt-all="1"]').click();
  expect(texts().length).toBe(3);
  calls.length = 0;
  d.querySelector('[data-pt-done="' + C + '"]').click();
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/handover/" + C && c.m === "PUT")!.body).toEqual({ done: true });
    expect(names()).toEqual(["app"]);
  });
  // Erledigtes liegt unten zum Zurückholen
  d.querySelector("[data-pt-doneopen]").click();
  d.querySelector('.ptdone [data-pt-done="' + C + '"]').click();
  await eventually(() => expect(names()).toEqual(["app", "shop"]));
  await close(w);
});

for (const kind of ["claude", "codex", "opencode"]) test("Punkt in neuen Chat übernehmen (" + kind + "): Agent im Projekt, Text wartet im Eingabefeld, der Punkt bleibt offen", async () => {
  const st = STATE as any, was = st.features;
  fake.HANDOVER = { on: true, ready: true, points: points(), check: null };
  st.features = { ...FEAT.features, kinds: [kind] };
  const w = await boot(), d = w.document as any, H = (w as any).HerdrApp;
  try {
    H.setTab("points");
    const btn = (id: string) => d.querySelector('[data-pt-chat="' + id + '"]');
    await until(() => btn(A));
    expect(btn(A).textContent).toBe("In neuen Chat übernehmen");
    calls.length = 0;
    btn(A).click();
    expect(btn(A).disabled).toBe(true);
    btn(A).click();
    const post = () => calls.filter(c => c.m === "POST" && c.p === "/api/agents");
    await until(() => post().length || null);
    expect(post()[0].body).toMatchObject({ agent: kind, project: "app", prompt: "" });
    // Schon vor dem Öffnen gemerkt, dann steht der Text im Feld des neuen Chats
    await eventually(() => expect(H.drafts["w1:p9"]).toBe("PR <b>ansehen</b>"));
    FakeWS.last!.push({ type: "state", data: { ...st, agents: [...st.agents, { ...st.agents[1], id: "w1:p9", tab: "w1:t9", kind, project: "app", cwd: "/home/alex/src/app", title: "", status: "idle", sessionId: "s99", dialog: null }] } });
    await eventually(() => expect(H.state.agent).toBe("w1:p9"));
    expect(d.getElementById("msg").value).toBe("PR <b>ansehen</b>");
    expect(post().length).toBe(1);
    expect(calls.some(c => c.p.endsWith("/prompt") || c.p.startsWith("/api/handover/"))).toBe(false);
    expect((fake.HANDOVER as any).points.find((p: any) => p.id === A).done).toBeNull();
  } finally { st.features = was; await close(w); }
});

test("Punkt in neuen Chat übernehmen: scheitert der Start, bleibt alles, wie es war", async () => {
  fake.HANDOVER = { on: true, ready: true, points: points(), check: null };
  const w = await boot(), d = w.document as any, H = (w as any).HerdrApp;
  H.setTab("points");
  await until(() => d.querySelector("[data-pt-chat]"));
  const post = H.API.post;
  H.API.post = async (p: string, b: any) => { if (p === "/api/agents") throw new Error("Projektordner fehlt"); return post(p, b); };
  d.querySelector('[data-pt-chat="' + C + '"]').click();
  await eventually(() => expect(d.getElementById("toast").textContent).toContain("Projektordner fehlt"));
  expect(d.querySelector('[data-pt-chat="' + C + '"]').disabled).toBe(false);
  expect(H.state.tab).toBe("points");
  expect(H.drafts).toEqual({});
  await close(w);
});

test("Seite: viele Punkte stehen zugeklappt, damit die Projekte auf einen Blick zu sehen sind", async () => {
  fake.HANDOVER = { on: true, ready: true, check: null, points: Array.from({ length: 24 }, (_, i) => ({ id: "0123456789" + (10 + i), project: i % 2 ? "app" : "shop", kind: i < 3 ? "user" : "todo", text: "Punkt " + i, created: i, done: null, saved: true })) };
  const w = await boot(), d = w.document as any;
  (w as any).HerdrApp.setTab("points");
  await until(() => d.querySelector(".ptgroup"));
  expect(d.querySelectorAll(".ptrow").length).toBe(0);
  expect([...d.querySelectorAll(".ptsub")].map((e: any) => e.textContent)).toEqual(["12 Punkte · 1 für dich", "12 Punkte · 2 für dich"]);
  // Ohne eingerichteten Agent gibt es nichts zu prüfen
  expect([...d.querySelectorAll("[data-pt-run]")].every((b: any) => b.disabled)).toBe(true);
  await close(w);
});

test("Seite: prüfen lassen mit gewähltem Agent, Fortschritt, abbrechen, Ergebnis je Punkt", async () => {
  fake.HANDOVER = { on: true, ready: true, points: points(), check: { avail, preferred: "claude", job: null, results: {} } };
  const w = await boot(), d = w.document as any;
  (w as any).HerdrApp.setTab("points");
  const sel = await until(() => d.getElementById("ptBy"));
  expect(sel.value).toBe("claude");
  sel.value = "codex"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  calls.length = 0;
  d.querySelector('[data-pt-run="app"]').click();
  await until(() => d.querySelector("[data-pt-cancel]"));
  expect(calls.find(c => c.p === "/api/handover/check" && c.m === "POST")!.body).toEqual({ project: "app", reviewer: "codex" });
  expect(d.querySelector(".ptcheckbox").textContent).toContain("Codex prüft app");
  expect([...d.querySelectorAll("[data-pt-run]")].every((b: any) => b.disabled)).toBe(true);
  d.querySelector("[data-pt-cancel]").click();
  await eventually(() => expect(d.querySelector(".ptcheckbox").textContent).toContain("Prüfung abgebrochen"));
  // Fertig: der Server meldet es über den WebSocket
  const h = fake.HANDOVER as any, r = (verdict: string, evidence: string) => ({ verdict, evidence, at: Date.now(), by: "codex" });
  h.points = h.points.map((p: any) => (p.id === B ? { ...p, done: Date.now() } : p));
  h.check = { avail, preferred: "claude", results: { [B]: r("done", "PR 7 ist gemergt"), [A]: r("unclear", "Kein <i>Beleg</i>"), [C]: r("open", "kasse.ts fehlt") },
    job: { state: "done", reviewer: "codex", name: "Codex", scope: "", at: 1, ended: Date.now(), total: 3, checked: 3, current: "", done: 1, open: 1, unclear: 1, errors: [{ project: "alt", error: "Projektordner nicht gefunden" }] } };
  FakeWS.last!.push({ type: "handover" });
  await eventually(() => expect(d.querySelector(".ptcheckbox").textContent).toContain("1 abgehakt, 1 noch offen, 1 unklar"));
  expect(d.querySelector(".ptcheckbox .derr").textContent).toBe("alt: Projektordner nicht gefunden");
  expect([...d.querySelectorAll(".ptverdict")].map((e: any) => e.textContent)).toEqual(["Geprüft: unklar Kein <i>Beleg</i>", "Geprüft: noch offen kasse.ts fehlt"]);
  d.querySelector("[data-pt-doneopen]").click();
  expect(d.querySelector(".ptdone .ptrow").textContent).toContain("von Codex abgehakt");
  expect(d.querySelector(".ptdone .ptverdict").textContent).toBe("PR 7 ist gemergt");
  await close(w);
});
