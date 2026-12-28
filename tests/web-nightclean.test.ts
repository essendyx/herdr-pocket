// Web-Oberfläche: Einstellungen, Daten und Sicherheit, Worktrees und Branches (nächtliches Aufräumen)
import { test, expect } from "bun:test";
import { boot, calls, change, fake, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const P = "/api/settings/worktree-cleanup";
const open = async () => {
  const w = await boot(), d = w.document;
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  await until(() => d.querySelector("#nightGroup #ncTime"));
  return { w, d, g: () => d.getElementById("nightGroup")! as any };
};
const puts = () => calls.filter(c => c.m === "PUT" && c.p === P).map(c => c.body);

test("Schalter, Uhrzeit, Mindestalter und Probelauf speichern sofort", async () => {
  fake.NIGHT = null; calls.length = 0;
  const { w, g } = await open();
  expect(g().querySelector("#ncTime").value).toBe("03:30");
  expect(g().querySelector('[data-nc-days="7"]').getAttribute("aria-pressed")).toBe("true");
  g().querySelector('[data-nc-days="14"]').click(); await tick();
  g().querySelector('[data-nc-mode="del"]').click(); await tick();
  change(w, g().querySelector("#ncTime"), "04:15"); await tick();
  g().querySelector('[data-nc-mode="off"]').click(); await tick();
  expect(puts()).toEqual([{ minDays: 14 }, { on: true, dry: false }, { time: "04:15" }, { on: false }]);
  expect(g().querySelector('[data-nc-mode="off"]').getAttribute("aria-pressed")).toBe("true");
  await w.happyDOM.abort(); w.close();
});

test("letzter Lauf: was gelöscht würde und was warum bleibt; Probelauf von Hand", async () => {
  const x = (branch: string, dir: string | null, why?: string) => ({ repo: "app", branch, dir, pr: 5, state: "merged", ...(why ? { why } : {}) });
  fake.NIGHT = { last: { at: Date.now(), ms: 1, dry: true, gone: [x("feat/<b>a", "/s/app-a"), x("feat/b", null)], kept: [x("feat/c", "/s/app-c", "2 Dateien geändert")], errors: [{ repo: "web", error: "HTTP 401" }] } };
  calls.length = 0;
  const { w, g } = await open();
  expect(g().textContent).toContain("Würde löschen: 2"); expect(g().textContent).toContain("feat/<b>a");
  expect(g().textContent).toContain("2 Dateien geändert"); expect(g().textContent).toContain("HTTP 401");
  g().querySelector("[data-nc-run]").click(); await tick();
  expect(calls.some(c => c.m === "POST" && c.p === P + "/run")).toBe(true);
  await w.happyDOM.abort(); w.close(); fake.NIGHT = null;
});

test("ohne GitHub-Verbindung: Hinweis und kein Probelauf", async () => {
  fake.NIGHT = { gh: false };
  const { w, g } = await open();
  expect(g().textContent).toContain("GitHub"); expect(g().querySelector("[data-nc-run]").disabled).toBe(true);
  await w.happyDOM.abort(); w.close(); fake.NIGHT = null;
});
