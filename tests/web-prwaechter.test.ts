// Web-Oberfläche: PR-Wächter (prwaechter.js) in den Einstellungen und als Sheet
import { test, expect } from "bun:test";
import { boot, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("PR-Wächter: einschalten, Kanal, Repos auslassen, hängende PRs ansehen", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, P = "/api/settings/pr-watch";
  let v: any = { on: false, repair: true, agent: false, channels: ["push"], email: "", skip: ["me/app"], gh: true, ready: { push: true, telegram: true, email: false }, sender: "", running: false,
    last: { at: Date.now(), checked: 2, sent: [], error: "", hanging: [{ repo: "me/shop", number: 7, title: "<b>Kasse</b>", url: "https://github.com/me/shop/pull/7", reason: "conflict", text: "Merge-Konflikt" }] } };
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
  q("#prwSkip").value = "me/app, me/alt"; q("[data-prw-skip]").click(); await until(() => puts.length === 5 || null);
  expect(puts).toEqual([{ on: true }, { channels: ["push", "telegram"] }, { repair: false }, { agent: true }, { skip: "me/app, me/alt" }]);
  expect(q("#prwLast").textContent).toContain("2 offene PRs, 1 hängt");
  q("[data-prw-show]").click();
  const sheet = await until(() => d.querySelector("#sheetHost .sheet"));
  expect(sheet.textContent).toContain("<b>Kasse</b>");
  expect(sheet.textContent).toContain("Merge-Konflikt");
  expect(sheet.querySelector("a")!.getAttribute("href")).toBe("https://github.com/me/shop/pull/7");
  await w.happyDOM.abort(); w.close();
});
