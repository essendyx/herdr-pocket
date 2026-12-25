// Einstellungen des nächtlichen Aufräumens (server/routes/nightclean.ts): lesen, ändern, Probelauf von Hand
import { test, expect } from "bun:test";
import { nightRoutes } from "../server/routes/nightclean.ts";
import { cfgOf, NightClean, type NightState, type Report } from "../server/nightclean.ts";
import { PLAIN } from "../server/backup.ts";

function setup(o: { gh?: boolean; ok?: boolean } = {}) {
  let cfg = cfgOf({}), st: NightState = { sched: 0, last: null, push: null };
  const rep: Report = { at: 1, ms: 2, dry: true, gone: [], kept: [], errors: [] };
  const night = new NightClean({ cfg: () => cfg, state: () => st, save: s => { st = s; }, ready: () => true, quiet: () => false, now: () => 5000, lang: () => "de", run: async () => rep, notify: async () => {}, changed: () => {} });
  const h = nightRoutes({ night, cfg: () => cfg, saveCfg: c => { cfg = c; }, state: () => st, gh: () => o.gh !== false, ok: () => o.ok !== false });
  const call = async (method: string, path: string, body?: unknown) => {
    const u = new URL("http://x" + path);
    const r = await h(new Request(u, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), u);
    return r && { status: r.status, body: await r.json() as any };
  };
  return { call, st: () => st };
}
const P = "/api/settings/worktree-cleanup";

test("lesen und ändern: nur Übergebenes, Ungültiges abgelehnt, kein sofortiger Lauf", async () => {
  const s = setup();
  expect((await s.call("GET", P))!.body).toEqual({ on: true, time: "03:30", minDays: 7, dry: true, gh: true, running: false, last: null });
  expect((await s.call("PUT", P, { dry: false, minDays: 14 }))!.body).toMatchObject({ on: true, dry: false, minDays: 14 });
  expect(s.st().sched).toBe(5000);
  expect((await s.call("PUT", P, { time: "99:00" }))!.status).toBe(400);
  expect((await s.call("GET", P))!.body.time).toBe("03:30");
  expect(await s.call("GET", "/api/anderes")).toBeNull();
});
test("Probelauf: Ergebnis steht danach in den Einstellungen; ohne GitHub oder herdr abgelehnt", async () => {
  const s = setup();
  // Der Lauf kann Minuten dauern: die Antwort kommt sofort, das Ergebnis über GET
  expect((await s.call("POST", P + "/run"))!.body.running).toBe(true);
  await new Promise(r => setTimeout(r, 10));
  expect((await s.call("GET", P))!.body).toMatchObject({ running: false, last: { dry: true, gone: [] } });
  expect((await setup({ gh: false }).call("POST", P + "/run"))!.status).toBe(409);
  expect((await setup({ ok: false }).call("POST", P + "/run"))!.status).toBe(503);
});
test("Einstellungen sind im Export dabei", () => { expect(PLAIN).toContain("nightclean.json"); });
