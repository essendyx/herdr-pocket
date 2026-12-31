// Web-Oberfläche: Speicherplatz-Warnung (speicher.js) in den Einstellungen
import { test, expect } from "bun:test";
import { boot, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Speicherplatz-Warnung: Schwelle, Kanäle, Gruppe, Empfänger, Test mit Fehler, ausschalten", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, P = "/api/settings/disk-alert";
  let v: any = { on: true, pct: 90, channels: ["push"], email: "", tgChat: "", disk: { pct: 75, free: 40 }, ready: { push: true, telegram: true, email: true }, sender: "me@example.com", tg: { on: true, def: "-1", groups: [{ id: "-1", title: "Allgemein" }, { id: "-2", title: "Server" }] }, last: null };
  const puts: any[] = [], get = H.API.get, put = H.API.put, post = H.API.post;
  H.API.get = (p: string) => (p === P ? Promise.resolve(v) : get(p));
  H.API.put = (p: string, b: any) => { if (p !== P) return put(p, b); puts.push(b); v = { ...v, ...b }; return Promise.resolve(v); };
  H.API.post = (p: string, b: any) => { if (p !== P + "/test") return post(p, b); v = { ...v, last: { at: Date.now(), pct: 75, test: true, sent: [{ channel: "push" }, { channel: "telegram", error: "<b>kaputt</b>" }] } }; return Promise.resolve(v); };
  (d.querySelector('[data-tab="settings"]') as any).click(); await tick(150);
  const g = () => d.getElementById("diskAlertGroup")!, tap = async (s: string) => { (g().querySelector(s) as any).click(); await tick(30); };
  expect(g().textContent).toContain("Gerade 75 % belegt");
  expect(g().querySelector('[data-da-pct="90"]')!.getAttribute("aria-pressed")).toBe("true");
  expect(d.getElementById("daTg")).toBeNull();
  await tap('[data-da-pct="85"]'); await tap('[data-da-ch="telegram"]'); await tap('[data-da-ch="email"]');
  const s = d.getElementById("daTg") as any; s.value = "-2"; s.dispatchEvent(new w.Event("change", { bubbles: true })); await tick(30);
  (d.getElementById("daMail") as any).value = "a@example.com"; await tap("[data-da-mail]");
  await tap("[data-da-test]");
  expect(g().textContent).toContain("Nicht verschickt: Telegram: <b>kaputt</b>");
  await tap("[data-da-on]");
  expect(puts).toEqual([{ pct: 85 }, { channels: ["push", "telegram"] }, { channels: ["push", "telegram", "email"] }, { tgChat: "-2" }, { email: "a@example.com" }, { on: false }]);
  expect(g().querySelector("[data-da-on]")!.getAttribute("aria-checked")).toBe("false");
  await w.happyDOM.abort(); w.close();
});
