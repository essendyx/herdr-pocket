// Web-Oberfläche: PR-Wächter (prwaechter.js) in den Einstellungen und als Sheet
import { test, expect } from "bun:test";
import { boot, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("PR-Wächter: einschalten, Kanal, Repos auslassen, hängende PRs ansehen", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, P = "/api/settings/pr-watch";
  let v: any = { on: false, repair: true, agent: false, main: true, channels: ["push"], email: "", skip: ["me/app"], gh: true, ready: { push: true, telegram: true, email: false }, sender: "", running: false, tgChat: "", tg: { on: true, def: "-1", groups: [{ id: "-1", title: "Allgemein" }, { id: "-2", title: "Mails" }] },
    last: { at: Date.now(), checked: 2, sent: [], error: "", hanging: [{ repo: "me/shop", number: 7, title: "<b>Kasse</b>", url: "https://github.com/me/shop/pull/7", reason: "conflict", text: "Merge-Konflikt" }, { main: "main", repo: "me/app", number: 9, title: "CI", url: "https://github.com/me/app/actions/runs/5", reason: "ci-failed", text: "CI rot" }] } };
  const puts: any[] = [], get = H.API.get, put = H.API.put;
  H.API.get = (p: string) => (p === P ? Promise.resolve(v) : get(p));
  H.API.put = (p: string, b: any) => { if (p !== P) return put(p, b); puts.push(b); v = { ...v, ...b, ...(b.skip !== undefined ? { skip: b.skip.split(", ") } : {}) }; return Promise.resolve(v); };
  H.setTab("prwatch");
  const q = (s: string) => d.querySelector("#prwGroup " + s) as any;
  await until(() => q("[data-prw-on]"));
  expect(q("[data-prw-on]").getAttribute("aria-checked")).toBe("false");
  expect(q('[data-prw-ch="email"]').hasAttribute("disabled")).toBe(true);
  q("[data-prw-on]").click(); await until(() => q('[data-prw-on][aria-checked="true"]'));
  q('[data-prw-ch="telegram"]').click(); await until(() => q('[data-prw-ch="telegram"][aria-pressed="true"]'));
  q("[data-prw-repair]").click(); await until(() => q('[data-prw-repair][aria-checked="false"]'));
  q("[data-prw-agent]").click(); await until(() => q('[data-prw-agent][aria-checked="true"]'));
  q("[data-prw-main]").click(); await until(() => q('[data-prw-main][aria-checked="false"]'));
  q("#prwSkip").value = "me/app, me/alt"; q("[data-prw-skip]").click(); await until(() => puts.length === 6 || null);
  expect(puts).toEqual([{ on: true }, { channels: ["push", "telegram"] }, { repair: false }, { agent: true }, { main: false }, { skip: "me/app, me/alt" }]);
  const page = await until(() => d.querySelector(".prwpage"));
  expect([...page.querySelectorAll(".prwnum b")].map((b: any) => b.textContent)).toEqual(["2", "1", "aus"]);
  // Der Knopf klappt die Einstellungen auf
  (d.querySelector("[data-prw-set]") as any).click(); expect((d.querySelector('[data-fold="prwGroup"]') as any).open).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Telegram-Gruppe wählen, bei Fehler zurück auf den alten Stand, Hinweis bei ausgeschaltetem Telegram", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  const base = { on: true, channels: ["telegram"], email: "", ready: { push: true, telegram: true, email: true }, sender: "", running: false, last: null, tgChat: "", tg: { on: true, def: "-1", groups: [{ id: "-1", title: "Allgemein" }, { id: "-2", title: "Mails" }] } };
  const st: any = { "/api/settings/pr-watch": { ...base, repair: true, agent: false, skip: [], gh: true }, "/api/settings/day-report": { ...base, time: "21:00" } };
  const puts: any[] = [], get = H.API.get, put = H.API.put; let broken = false;
  H.API.get = (p: string) => (st[p] ? Promise.resolve(st[p]) : get(p));
  H.API.put = (p: string, b: any) => { if (!st[p]) return put(p, b); if (broken) return Promise.reject(new Error("kaputt")); puts.push([p, b]); st[p] = { ...st[p], ...b }; return Promise.resolve(st[p]); };
  (d.querySelector('[data-tab="settings"]') as any).click();
  const pick = (id: string, v: string) => { const s = d.getElementById(id) as any; s.value = v; s.dispatchEvent(new w.Event("change", { bubbles: true })); };
  for (const [id, p] of [["prwTg", "/api/settings/pr-watch"], ["dayTg", "/api/settings/day-report"]]) {
    H.setTab(id === "prwTg" ? "prwatch" : "settings");
    const s = await until(() => d.getElementById(id) as any);
    expect([...s.options].map((o: any) => [o.value, o.textContent])).toEqual([["", "Standard (Allgemein)"], ["-2", "Mails"]]);
    pick(id, "-2"); await until(() => puts.length || null);
    expect(puts.pop()).toEqual([p, { tgChat: "-2" }]);
    await until(() => (d.getElementById(id) as any)?.value === "-2");
    broken = true; pick(id, ""); await until(() => (d.getElementById(id) as any)?.value === "-2"); broken = false;
  }
  st["/api/settings/pr-watch"] = { ...st["/api/settings/pr-watch"], channels: ["push"], ready: { push: true, telegram: false, email: true }, tg: { on: false, def: "", groups: [] } };
  H.setTab("prwatch"); H.prwLoad(); await until(() => (d.getElementById("prwGroup") && !d.getElementById("prwTg")) || null);
  expect(d.getElementById("prwGroup")!.textContent).toContain("Telegram ist unter Funktionen ausgeschaltet");
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: scheitert das Speichern, springen Schalter und Auswahl zurück", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, put = H.API.put;
  (d.querySelector('[data-tab="settings"]') as any).click();
  await until(() => d.querySelector('[data-feat="telegram"]'));
  let n = 0;
  H.API.put = (p: string, b: any) => (p === "/api/settings" || p === "/api/settings/features" ? (n++, Promise.reject(new Error("kaputt"))) : put(p, b));
  const back = async (sel: string, attr: string) => {
    const was = (d.querySelector(sel) as any).getAttribute(attr), before = n;
    (d.querySelector(sel) as any).click(); await until(() => n > before || null);
    await until(() => (d.querySelector(sel) as any).getAttribute(attr) === was);
    expect((d.querySelector(sel) as any).getAttribute(attr)).toBe(was);
  };
  await back('[data-sw="done"]', "aria-checked");
  await back('[data-sw="quiet"]', "aria-checked");
  await back('[data-hang-min="30"]', "aria-pressed");
  await back('[data-week-warn="20"]', "aria-pressed");
  await back('[data-sleep-hours="48"]', "aria-pressed");
  await back('[data-row-part="2:plan"]', "aria-pressed");
  await back('[data-feat="search"]', "aria-checked");
  expect(H.settings.notify.done).toBe(true);
  const q = d.querySelector('[data-quiet-hour="quietFrom"]') as any;
  q.value = "20"; q.dispatchEvent(new w.Event("change", { bubbles: true }));
  await until(() => (d.querySelector('[data-quiet-hour="quietFrom"]') as any).value === "22");
  await w.happyDOM.abort(); w.close();
});

test("Seite PR-Wächter: Knopf mit Zähler, Status, Fälle, Verlauf mit Link zum Chat, leerer Verlauf, Live-Update", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, P = "/api/settings/pr-watch", at = Date.now();
  // Oben neben dem Namen (Handy) und in der Symbolleiste (Rechner), nur, wo er etwas tun kann
  const knob = () => d.querySelector('#p-list .topbar [data-tab="prwatch"]') as any, has = () => !knob().hidden && !(d.querySelector('#rail [data-tab="prwatch"]') as any).hidden, badge = () => knob().querySelector(".badge") as any;
  expect(has()).toBe(false);
  let v: any = { on: true, repair: true, agent: true, main: true, channels: ["push"], email: "", skip: [], gh: true, ready: { push: true, telegram: false, email: false }, sender: "", running: false, next: at + 60_000, quiet: true, tgChat: "", tg: { on: false, def: "", groups: [] }, log: [], last: null };
  const get = H.API.get, runs: string[] = [];
  H.API.get = (p: string) => (p === P ? Promise.resolve(v) : p === "/api/history" ? Promise.resolve({ items: [{ key: "s:1", sessionId: "s-alt", kind: "claude", project: "app", cwd: "/x/app-autofix", title: "" }] }) : get(p));
  H.API.post = (p: string) => { runs.push(p); v = { ...v, running: false }; return Promise.resolve(v); };
  H.prwLoad(); await until(() => has() || null);
  expect(badge().hidden).toBe(true);
  expect(d.querySelector('.tabbar [data-tab="prwatch"]')).toBeNull();
  knob().click();
  const page = () => d.querySelector(".prwpage") as any;
  await until(() => page());
  for (const s of ["Eingeschaltet", "Nächste Prüfung gegen", "Ruhezeit", "Noch nicht geprüft", "Noch keine Ereignisse"]) expect(page().textContent).toContain(s);
  // Vor der ersten Prüfung weiß die App nicht, ob etwas hängt
  expect(page().textContent).not.toContain("Gerade hängt nichts");
  const live = H.S.agents[0], c = { repo: "me/shop", number: 7, title: "<b>Kasse</b>", url: "https://github.com/me/shop/pull/7", reason: "conflict" };
  v = { ...v, quiet: false, last: { at, checked: 3, sent: [], error: "GitHub weg", mainError: "", hanging: [{ ...c, text: "Merge-Konflikt, ein Agent wurde dafür gestartet" }] }, log: [
    { ...c, at, kind: "agent", text: "Agent gestartet", pane: live.id, dir: live.home || live.cwd }, { ...c, at, kind: "agent", text: "Agent gestartet", pane: live.id, dir: "/x/app-autofix" },
    { at: at - 86400_000 * 3, kind: "error", text: "Prüfung gescheitert", error: "GitHub weg", n: 4 }, { ...c, url: "javascript:alert(1)", at, kind: "found", text: "Hängt: Merge-Konflikt" }] };
  // So meldet der Server eine Prüfung über den WebSocket
  H.prwLoad(); await until(() => page().querySelector(".prwlog"));
  expect(badge().textContent).toBe("1");
  expect(d.querySelector('#rail [data-prw-badge]')!.textContent).toBe("1");
  const rows = [...page().querySelectorAll(".prwlog .row")] as any[];
  expect(rows).toHaveLength(4); expect(rows[0].textContent).toContain("<b>Kasse</b>"); expect(rows[2].textContent).toContain("4-mal"); expect(rows[2].className).toContain("bad");
  expect(rows[3].querySelector("a")).toBeNull(); expect(rows[0].querySelector("a").getAttribute("href")).toBe("https://github.com/me/shop/pull/7");
  expect(page().textContent).toContain("Fehlgeschlagen: GitHub weg");
  (d.querySelector("[data-prw-run]") as any).click(); expect(runs).toEqual([P + "/run"]);
  // Beendeter Agent: seine Sitzung, nicht der Agent, der jetzt dieselbe Fensternummer hat
  let opened: any = null; H.openSession = (s: any) => { opened = s; };
  rows[1].querySelector("[data-prw-agentof]").click(); await until(() => opened); expect(opened.sessionId).toBe("s-alt");
  (page().querySelector('[data-prw-agentof="0"]') as any).click(); expect(H.state.agent).toBe(live.id);
  await w.happyDOM.abort(); w.close();
});
