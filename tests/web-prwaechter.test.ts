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
  (d.querySelector('[data-tab="settings"]') as any).click();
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
  expect(q("#prwLast").textContent).toContain("2 offene PRs, 1 hängt, 1 Workflow auf dem Hauptbranch rot");
  q("[data-prw-show]").click();
  const sheet = await until(() => d.querySelector("#sheetHost .sheet"));
  expect(sheet.textContent).toContain("<b>Kasse</b>");
  expect(sheet.textContent).toContain("Merge-Konflikt"); expect(sheet.textContent).toContain("me/app (main)");
  expect(sheet.querySelector("a")!.getAttribute("href")).toBe("https://github.com/me/shop/pull/7");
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
    const s = await until(() => d.getElementById(id) as any);
    expect([...s.options].map((o: any) => [o.value, o.textContent])).toEqual([["", "Standard (Allgemein)"], ["-2", "Mails"]]);
    pick(id, "-2"); await until(() => puts.length || null);
    expect(puts.pop()).toEqual([p, { tgChat: "-2" }]);
    await until(() => (d.getElementById(id) as any)?.value === "-2");
    broken = true; pick(id, ""); await until(() => (d.getElementById(id) as any)?.value === "-2"); broken = false;
  }
  st["/api/settings/pr-watch"] = { ...st["/api/settings/pr-watch"], channels: ["push"], ready: { push: true, telegram: false, email: true }, tg: { on: false, def: "", groups: [] } };
  H.prwLoad(); await until(() => !d.getElementById("prwTg") || null);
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
  await back('[data-row-lines="3"]', "aria-pressed");
  await back('[data-feat="search"]', "aria-checked");
  expect(H.settings.notify.done).toBe(true);
  const q = d.querySelector('[data-quiet-hour="quietFrom"]') as any;
  q.value = "20"; q.dispatchEvent(new w.Event("change", { bubbles: true }));
  await until(() => (d.querySelector('[data-quiet-hour="quietFrom"]') as any).value === "22");
  await w.happyDOM.abort(); w.close();
});
