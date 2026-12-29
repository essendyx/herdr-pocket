// Web-Oberfläche: eingehende Webhooks (webhooks.js) in den Einstellungen
import { test, expect } from "bun:test";
import { boot, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Webhook anlegen, Adresse einmal zeigen, Verlauf mit Chat, Rückfragen erlauben, Löschen mit zweitem Tipp", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, calls: any[] = [];
  const hook = { id: "aaaaaaaaaaaa", name: "<b>Kuma</b>", kind: "kuma", on: true, project: "infra", engine: "claude", model: "", effort: "", mode: "auto", costLimit: null, instruction: "x", rights: "report", tools: [], unguarded: false, delay: 60, maxAgents: 1, protection: "hook", now: { engine: "claude", model: "", effort: "", mode: "auto" }, gone: "Modell weg" };
  let v: any = { hooks: [], open: [], log: [], base: "https://app.example.com/api/hook/", projects: ["infra", "web"], standard: "claude", engines: [{ id: "agy", protection: "none" }, { id: "claude", protection: "hook" }], delays: [0, 60], maxAgents: [1, 2], devices: 1, promptMax: 20000, templates: { kuma: "Kuma {{dienst}}", json: "Allgemein" }, sample: { title: "T", kunde: { name: "N" } } };
  for (const m of ["get", "post", "put", "del"]) {
    const old = H.API[m];
    H.API[m] = (p: string, b?: any) => {
      if (!p.startsWith("/api/webhooks")) return old(p, b);
      if (m !== "get") calls.push([m, p, b]);
      if (p.endsWith("/preview")) return Promise.resolve({ event: "down", text: "Tu <b>x</b>", vars: [{ n: "meldung", a: 3, b: 11 }], missing: ["foo"] });
      if (m === "post" && p === "/api/webhooks") { v = { ...v, hooks: [hook], log: [{ at: Date.now(), hook: hook.id, kind: "agent", service: "<i>Shop</i>", run: "r1", pane: "p", dir: "/src/infra", level: "report", protection: "hook", live: "busy" }, { at: Date.now(), hook: hook.id, kind: "down", service: "Shop", n: 3, msg: "timeout" }] }; return Promise.resolve({ ...v, created: { id: hook.id, url: "https://app.example.com/api/hook/a/TOKEN", short: "https://app.example.com/api/hook/a", token: "TOKEN" } }); }
      return Promise.resolve(v);
    };
  }
  H.setTab("settings"); await H.whLoad();
  const g = (s: string) => d.querySelector("#whGroup " + s) as any, s = (x: string) => d.querySelector("#sheetHost " + x) as any;
  (await until(() => g("[data-wh-new]:not([disabled])"))).click(); await until(() => s(".whedit"));
  // Vorgabe ist der Standard der App, ohne eigene Modellwahl; bei jeder Agent-Art steht, ob sich die Rechte erzwingen lassen
  expect(s('[data-wh-set="engine"][aria-pressed="true"]').dataset.val).toBe(""); expect(s('[data-pick="new"]')).toBeNull(); expect(s("#whCost")).not.toBeNull();
  expect([...d.querySelectorAll('#sheetHost [data-wh-set="engine"]')].map((b: any) => [b.dataset.val, !!b.querySelector(".derr")])).toEqual([["", false], ["agy", true], ["claude", false]]);
  expect(s('[data-wh-set="rights"][aria-pressed="true"]').dataset.val).toBe("report");
  // Vorlage füllt den Prompt, Platzhalter landen an der Schreibmarke, die Vorschau nutzt den ungespeicherten Text
  expect(s("#whText").value).toBe("Kuma {{dienst}}");
  s('[data-wh-set="kind"][data-val="json"]').click(); expect(s("#whText").value).toBe("Allgemein");
  expect(s('[data-wh-ins="kunde.name"]')).not.toBeNull();
  s("#whText").value = "Mein "; s("#whText").setSelectionRange(5, 5); s('[data-wh-ins="title"]').click(); expect(s("#whText").value).toBe("Mein {{title}}");
  s("[data-wh-pre]").click(); await until(() => s(".whpre"));
  expect(calls.pop()).toMatchObject(["post", "/api/webhooks/preview", { instruction: "Mein {{title}}", sample: { title: "T" } }]);
  expect([s(".whpre mark").textContent, s(".whpre b"), s("#whPre").textContent.includes("foo")]).toEqual(["<b>x</b>", null, true]);
  s('[data-wh-set="kind"][data-val="kuma"]').click(); expect(s("#whText").value).toBe("Mein {{title}}");
  s("#whName").value = "Mein Kuma"; s('[data-wh-set="rights"][data-val="fix"]').click(); expect(s("#whName").value).toBe("Mein Kuma");
  s('[data-wh-set="engine"][data-val="agy"]').click(); expect(s("[data-wh-ung]").getAttribute("aria-checked")).toBe("false"); expect(s("#whCost")).toBeNull();
  s('[data-wh-set="engine"][data-val="claude"]').click(); expect(s("[data-wh-ung]")).toBeNull();
  s("#whCost").value = "2,5"; s("#whProj").value = "web"; s("[data-wh-save]").click();
  await until(() => s("#whUrl"));
  expect(s("#whUrl").value).toEndWith("/TOKEN");
  expect(calls[0]).toMatchObject(["post", "/api/webhooks", { name: "Mein Kuma", instruction: "Mein {{title}}", project: "web", engine: "claude", rights: "fix", costLimit: "2.5", delay: 60, maxAgents: 1, model: "", unguarded: false }]);
  s("[data-close-btn]").click(); await until(() => !s("#whUrl") || null);
  expect(d.body.innerHTML).not.toContain("TOKEN");
  // Fremder Text wird nie zu HTML
  expect(g(".whhook .derr").textContent).toBe("Modell weg");
  expect(g("b b")).toBeNull(); expect(g("i")).toBeNull(); expect(g(".whlog").textContent).toContain("3-mal");
  g("[data-wh-lift]").click(); expect(calls.length).toBe(1); g("[data-wh-lift]").click(); await until(() => calls.length === 2 || null);
  expect(calls[1][1]).toBe("/api/webhooks/runs/r1/lift");
  g("[data-wh-on]").click(); await until(() => calls.length === 3 || null); expect(calls[2]).toEqual(["put", "/api/webhooks/" + hook.id, { on: false }]);
  g("[data-wh-del]").click(); expect(calls.length).toBe(3); g("[data-wh-del]").click(); await until(() => calls.length === 4 || null); expect(calls[3][0]).toBe("del");
  await w.happyDOM.abort(); w.close();
});
