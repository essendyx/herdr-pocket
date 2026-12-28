// Web-Oberfläche: aufgeräumte Ansichten. Symbolleiste, ein Agent-Menü für alle Stellen, Aktivitätsspalte,
// Kopf des Chats am Handy und „Neue Anfrage“ über dem Eingabefeld
import { test, expect } from "bun:test";
import { boot, calls, FakeWS, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const desk = (w: any) => { w.matchMedia = (q: string) => ({ matches: /min-width: (960|1320)px/.test(q), media: q, addEventListener() {}, removeEventListener() {} }); };
const A = { ...STATE.agents[1], status: "idle", dialog: null };
const push = async (agents: any[]) => { FakeWS.last!.push({ type: "state", data: { ...STATE, agents } }); await tick(); };
const open = async (d: any, id: string) => { d.querySelector('[data-agent="' + id + '"]').click(); await until(() => d.querySelector("[data-agent-menu]")); };

test("Symbolleiste: jeder Bereich mit einem Klick, das Backlog gehört zu Aufträge, eingeklappte Liste geht wieder auf", async () => {
  const w = await boot(desk), d = w.document as any, H = (w as any).HerdrApp;
  await push(STATE.agents);
  FakeWS.last!.push({ type: "state", data: { ...STATE, browser: true, assistant: { token: "" } } }); await tick();
  d.querySelectorAll('[data-tab="prwatch"]').forEach((b: any) => { b.hidden = false; });
  const btns = () => [...d.querySelectorAll("#rail .rl")].filter((b: any) => !b.hidden) as any[];
  expect(btns().map(b => b.dataset.tab)).toEqual(["agents", "projects", "browser", "points", "prwatch", "jobs", "assistant", "activity", "settings"]);
  expect(btns().map(b => b.querySelector(".rlname").textContent)).toEqual(["Agents", "Projekte", "Browser", "Punkte", "PRs", "Aufträge", "Assistent", "Aktivität", "Einst."]);
  for (const b of btns()) {
    b.click(); await tick(20);
    expect(H.state.tab).toBe(b.dataset.tab);
    expect([...d.querySelectorAll('#rail [aria-current="page"]')]).toEqual([b]);
  }
  H.navCount(120, "data-prw-badge");
  expect(d.querySelector("#rail [data-prw-badge]").textContent).toBe("99+");
  // Backlog als Reiter
  d.querySelector('#rail [data-tab="jobs"]').click(); await tick(20);
  d.querySelector('#p-main .segw [data-tab="backlog"]').click(); await tick(20);
  expect(H.state.tab).toBe("backlog");
  expect(d.querySelector('#rail [aria-current="page"]').dataset.tab).toBe("jobs");
  expect(d.querySelector('#p-main .segw [aria-pressed="true"]').dataset.tab).toBe("backlog");
  // Einklappen: Knopf sagt, was er tut; Agents klappt wieder auf, andere Bereiche nicht
  const app = d.querySelector(".app"), tg = d.querySelector('#rail [data-pane-toggle="list"]');
  tg.click();
  expect([app.dataset.list, tg.getAttribute("aria-expanded"), tg.title]).toEqual(["closed", "false", "Seitenleiste ausklappen (Strg+B)"]);
  d.querySelector('#rail [data-tab="settings"]').click(); await tick(20);
  expect(app.dataset.list).toBe("closed");
  d.querySelector('#rail [data-tab="agents"]').click(); await tick(20);
  expect([app.dataset.list, H.state.tab]).toEqual(["open", "agents"]);
  await w.happyDOM.abort(); w.close();
});

test("Symbolleiste: Projekte zeigt die Projektliste, jeder andere Bereich die Agentliste, egal was vorher offen war", async () => {
  const w = await boot(desk), d = w.document as any, H = (w as any).HerdrApp;
  FakeWS.last!.push({ type: "state", data: { ...STATE, browser: true, assistant: { token: "" } } }); await tick();
  d.querySelectorAll('[data-tab="prwatch"]').forEach((b: any) => { b.hidden = false; });
  const go = async (t: string) => { d.querySelector('#rail [data-tab="' + t + '"]').click(); await tick(20); };
  // Was die Leiste wirklich zeigt, nicht nur der Zustand
  const shows = () => [H.state.list, d.querySelector("#q").placeholder, d.querySelector("#counts").hidden, !!d.querySelector("#listBody [data-project]"), !!d.querySelector("#listBody [data-card]")];
  const AGENTS = ["agents", "Projekt oder Thema suchen", false, false, true], PROJECTS = ["projects", "Projekt suchen", true, true, false];
  const others = ([...d.querySelectorAll("#rail .rl")] as any[]).filter(b => !b.hidden).map(b => b.dataset.tab).filter(t => t !== "projects");
  expect(others.length).toBe(8);
  for (const from of ["projects", "agents"]) for (const t of others) {
    await go(from); expect(shows()).toEqual(from === "projects" ? PROJECTS : AGENTS);
    await go(t); expect([t, ...shows()]).toEqual([t, ...AGENTS]);
    await go("projects"); expect([t, ...shows()]).toEqual([t, ...PROJECTS]);
  }
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Rechtsklick und „…“ zeigen dieselben Einträge in derselben Reihenfolge, für jede Agent-Art", async () => {
  const w = await boot(desk), d = w.document as any;
  const items = () => [...d.querySelectorAll("#ctxHost [data-cm]")].map((b: any) => b.textContent);
  for (const o of [{ kind: "claude" }, { kind: "claude", status: "working", bg: 2 }, { kind: "codex", model: "gpt-5.5" }, { kind: "agy" }, { kind: "opencode", sessionId: null }]) {
    await push([{ ...A, ...o }]);
    await open(d, "w1:p2");
    const hit = d.querySelector('.card[data-card="w1:p2"] .title');
    hit.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
    const card = items();
    d.querySelector("[data-agent-menu]").click();
    expect(card[0]).toBe("Öffnen");
    expect(items()).toEqual(card.slice(1));
    expect(items().includes("Alles stoppen (mit Hintergrund-Agents)")).toBe(!!(o as any).bg);
    expect(items().includes("Neue Anfrage (Verlauf leeren)")).toBe((o as any).status !== "working");
    d.body.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
  }
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü am Handy: dieselben Einträge als Liste im Sheet, was im Kopf fehlt, steht darin", async () => {
  const w = await boot(), d = w.document as any, H = (w as any).HerdrApp;
  await open(d, "w1:p2");
  d.querySelector("[data-agent-menu]").click();
  const l = [...d.querySelectorAll("#sheetHost .smenu [data-act]")].map((b: any) => b.textContent);
  expect(l).toEqual(H.agentItems(H.byId("w1:p2")).map((i: any) => i.l));
  for (const x of ["Status abfragen", "Live-Gespräch"]) expect(l).toContain(x);
  // Im Kopf stehen sie nur am Rechner
  for (const s of ["[data-status]", "[data-talk]"]) expect(d.querySelector(".dhead " + s).classList.contains("desk-only")).toBe(true);
  expect(d.querySelector(".dhead [data-stop], .dhead .stopbtn").classList.contains("desk-only")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Handy: Modus, Modell und Effort in einem Knopf, der alle drei einstellt", async () => {
  const w = await boot(), d = w.document as any;
  await open(d, "w1:p2");
  const one = d.querySelector(".cfgrow .cfgone");
  expect(one.textContent).toBe("Auto · Sonnet 5.5 · mittel");
  expect(one.classList.contains("mobile-only")).toBe(true);
  for (const k of ["mode", "model", "effort"]) expect(d.querySelector('.cfgrow [data-cfg="' + k + '"]').classList.contains("desk-only")).toBe(true);
  one.click();
  await until(() => d.querySelector('#sheetHost [data-set="mode"]'));
  const t = d.querySelector("#sheetHost").textContent;
  for (const x of ["Modus", "Modell", "Effort"]) expect(t).toContain(x);
  await w.happyDOM.abort(); w.close();
});

test("Neue Anfrage über dem Eingabefeld: zweites Tippen bestätigt, der Server wählt den Befehl; beim Arbeiten gesperrt", async () => {
  const w = await boot(), d = w.document as any;
  await open(d, "w1:p2");
  const key = () => d.querySelector(".keys [data-newchat]");
  expect(d.querySelector('.keys [data-key="/clear"]')).toBeNull();
  expect(key().disabled).toBe(true);
  await push([{ ...A, kind: "codex", model: "gpt-5.5" }]);
  await until(() => !key().disabled || null);
  calls.length = 0;
  key().click(); await tick(20);
  expect(key().classList.contains("armed")).toBe(true);
  expect(calls.some(c => c.p.endsWith("/newchat"))).toBe(false);
  key().click();
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/newchat"));
  await w.happyDOM.abort(); w.close();
});

test("Aktivitätsspalte: auf der Seite Aktivität und in den Einstellungen weg, die gemerkte Wahl bleibt", async () => {
  const w = await boot(desk), d = w.document as any, H = (w as any).HerdrApp, act = () => d.querySelector(".app").dataset.act;
  expect(act()).toBe("open");
  for (const wahl of ["open", "closed"]) {
    if (wahl === "closed") H.togglePane("act");
    for (const t of ["activity", "settings"]) {
      H.setTab(t); await tick(20);
      expect(act()).toBe("none");
      expect(H.actOpen()).toBe(false);
      // Umschalten geht dort nicht und ändert auch die Wahl nicht
      H.togglePane("act");
      expect(act()).toBe("none");
      H.setTab("agents"); await tick(20);
      expect(act()).toBe(wahl);
    }
  }
  await w.happyDOM.abort(); w.close();
});
