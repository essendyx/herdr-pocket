// Web-Oberfläche: aufgeräumte Ansichten. Menü „Weitere Bereiche“, ein Agent-Menü für alle Stellen, Aktivitätsspalte,
// Kopf des Chats am Handy und „Neue Anfrage“ über dem Eingabefeld
import { test, expect } from "bun:test";
import { boot, calls, FakeWS, openMore, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const desk = (w: any) => { w.matchMedia = (q: string) => ({ matches: /min-width: (960|1320)px/.test(q), media: q, addEventListener() {}, removeEventListener() {} }); };
const A = { ...STATE.agents[1], status: "idle", dialog: null };
const push = async (agents: any[]) => { FakeWS.last!.push({ type: "state", data: { ...STATE, agents } }); await tick(); };
const open = async (d: any, id: string) => { d.querySelector('[data-agent="' + id + '"]').click(); await until(() => d.querySelector("[data-agent-menu]")); };

test("Weitere Bereiche: am Rechner mit Aufträgen, am Handy ohne das, was unten steht; Zähler zusammen am Knopf", async () => {
  for (const on of [true, false]) {
    const w = await boot(on ? desk : undefined), d = w.document as any, H = (w as any).HerdrApp;
    H.navPrw(true); H.navCount("backlog", 3, "data-bl-badge");
    const badge = d.querySelector("[data-more] .badge");
    expect([badge.textContent, badge.hidden, badge.classList.contains("bad")]).toEqual(["3", false, false]);
    H.navCount("prwatch", 2, "data-prw-badge");
    expect([badge.textContent, badge.classList.contains("bad")]).toEqual(["5", true]);
    expect(openMore(d)).toEqual([...(on ? ["Aufträge"] : []), "Offene Punkte", "Backlog3", "PR-Wächter2", "Gespräch über alle Agents"]);
    expect(d.querySelector("[data-more]").getAttribute("aria-expanded")).toBe("true");
    // Nochmal auf den Knopf: nur zu, nicht gleich wieder auf
    d.querySelector("[data-more]").dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
    d.querySelector("[data-more]").click();
    expect(d.querySelector("#ctxHost .ctxmenu")).toBeNull();
    expect(d.querySelector("[data-more]").getAttribute("aria-expanded")).toBe("false");
    openMore(d, "Backlog"); await tick();
    expect(H.state.tab).toBe("backlog");
    openMore(d);
    expect(d.querySelector('#ctxHost [aria-current="page"]').textContent).toStartWith("Backlog");
    await w.happyDOM.abort(); w.close();
  }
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
