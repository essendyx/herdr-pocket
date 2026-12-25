// Web-Oberfläche: Tagesrückblick (rueckblick.js) in den Einstellungen und als Sheet
import { test, expect } from "bun:test";
import { boot, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Tagesrückblick: aus, Kanäle wählen, einschalten, letzten ansehen", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  let v: any = { on: false, time: "21:00", channels: ["push"], email: "", ready: { push: true, telegram: true, email: false }, sender: "", running: false,
    last: { at: Date.now(), day: "2026-12-25", agents: 1, text: "**shop** (Codex)\nErgebnis: <b>fertig</b>", sent: [{ channel: "push" }], error: "" } };
  const puts: any[] = [], get = H.API.get, put = H.API.put;
  H.API.get = (p: string) => (p === "/api/settings/day-report" ? Promise.resolve(v) : get(p));
  H.API.put = (p: string, b: any) => { if (p !== "/api/settings/day-report") return put(p, b); puts.push(b); v = { ...v, ...b }; return Promise.resolve(v); };
  (d.querySelector('[data-tab="settings"]') as any).click();
  await tick(150);
  const g = () => d.getElementById("dayGroup")!;
  expect(g().querySelector("[data-day-on]")!.getAttribute("aria-checked")).toBe("false");
  expect(g().querySelector('[data-day-ch="email"]')!.hasAttribute("disabled")).toBe(true);
  (g().querySelector('[data-day-ch="telegram"]') as any).click(); await tick(30);
  (g().querySelector("[data-day-on]") as any).click(); await tick(30);
  expect(puts).toEqual([{ channels: ["push", "telegram"] }, { on: true }]);
  expect(g().querySelector("[data-day-on]")!.getAttribute("aria-checked")).toBe("true");
  (g().querySelector("[data-day-show]") as any).click(); await tick(30);
  const sheet = d.querySelector("#sheetHost .msg-text")!;
  expect(sheet.textContent).toContain("Ergebnis: <b>fertig</b>");
  await w.happyDOM.abort(); w.close();
});
