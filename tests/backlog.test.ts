import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Backlog, cleanBacklog, BACKLOG_FILE } from "../server/backlog.ts";
import { backlogRoutes } from "../server/routes/backlog.ts";
import { agentApiRoutes, callerOf } from "../server/routes/agentapi.ts";
import { NotifyLimit } from "../server/agentapi.ts";

const dir = () => mkdtempSync(join(tmpdir(), "backlog-"));
const req = (method: string, path: string, body?: unknown) => [new Request("http://x" + path, { method, body: body === undefined ? undefined : JSON.stringify(body) }), new URL("http://x" + path)] as const;

test("Backlog: anlegen oben, ändern, abhaken, Datei atomar und nur für den Nutzer lesbar", () => {
  const d = dir();
  let changes = 0;
  const b = new Backlog(d, () => changes++, () => 1000);
  const a = b.add({ text: "  Erste Idee\r\nzweite Zeile  ", project: "idlegame", kind: "codex" });
  const c = b.add({ text: "Zweite", project: "../etc", kind: "unbekannt" });
  expect(b.list().map(x => x.id)).toEqual([c.id, a.id]);
  expect(a).toMatchObject({ text: "  Erste Idee\nzweite Zeile", project: "idlegame", kind: "codex", created: 1000, done: null, started: null });
  // Pfade und unbekannte Agent-Arten fallen weg
  expect(c).toMatchObject({ project: "", kind: "" });
  b.update(a.id, { done: true });
  expect(b.list().find(x => x.id === a.id)!.done).toBe(1000);
  b.update(a.id, { done: false, text: "Neu", started: { pane: "w1:p9" } });
  expect(b.list().find(x => x.id === a.id)).toMatchObject({ text: "Neu", done: null, started: { pane: "w1:p9", at: 1000 } });
  expect(() => b.update(a.id, { text: "   " })).toThrow("Text fehlt");
  expect(() => b.update(a.id, { started: { pane: "; rm -rf /" } })).toThrow("Agent ungültig");
  expect(() => b.update("gibtsnicht", { done: true })).toThrow("Eintrag nicht gefunden");
  expect(changes).toBe(4);
  const saved = JSON.parse(readFileSync(join(d, BACKLOG_FILE), "utf8"));
  expect(saved.length).toBe(2);
  expect(statSync(join(d, BACKLOG_FILE)).mode & 0o777).toBe(0o600);
  // Neu geladen: gleicher Stand
  expect(new Backlog(d).list()).toEqual(b.list());
});

test("Backlog: Löschen mit Rückgängig an die alte Stelle, Sortieren", () => {
  const b = new Backlog(dir());
  const [x3, x2, x1] = [b.add({ text: "1" }), b.add({ text: "2" }), b.add({ text: "3" })].reverse();
  expect(b.list().map(x => x.text)).toEqual(["3", "2", "1"]);
  const r = b.remove(x2.id);
  expect(r.index).toBe(1);
  expect(b.list().map(x => x.text)).toEqual(["3", "1"]);
  b.restore(r.item, r.index);
  expect(b.list().map(x => x.text)).toEqual(["3", "2", "1"]);
  // Doppeltes Rückgängig legt nichts doppelt an
  b.restore(r.item, r.index);
  expect(b.list().length).toBe(3);
  b.order([x3.id, x2.id, x1.id].reverse());
  expect(b.list().map(x => x.text)).toEqual(["1", "2", "3"]);
  // Unbekannte IDs zählen nicht, nicht genannte Einträge (neu von einem anderen Gerät) kommen davor
  const n = b.add({ text: "neu" });
  b.order(["zzz", x3.id, x1.id]);
  expect(b.list().map(x => x.text)).toEqual(["neu", "2", "3", "1"]);
  expect(b.list()[0].id).toBe(n.id);
  expect(() => b.order("x")).toThrow("Reihenfolge ungültig");
});

test("cleanBacklog: kaputte Einträge raus, IDs eindeutig, Längen begrenzt", () => {
  const r = cleanBacklog([{ id: "a", text: "ok", created: 5 }, { id: "a", text: "doppelt" }, { text: "" }, null, "x", { id: "<b>", text: "t".repeat(30000), done: -1, started: { pane: "w1:p2", at: 7 }, by: "  web  " }], 99);
  expect(r.length).toBe(3);
  expect(r[0]).toMatchObject({ id: "a", text: "ok", created: 5, project: "", kind: "", done: null, started: null });
  expect(r[1].id).not.toBe("a");
  expect(r[1].created).toBe(99);
  expect(r[2].id).toMatch(/^[\w-]+$/);
  expect(r[2].text.length).toBe(20000);
  expect(r[2]).toMatchObject({ done: null, started: { pane: "w1:p2", at: 7 }, by: "web" });
  expect(cleanBacklog({})).toEqual([]);
  // Kaputte Datei: leere Liste statt Absturz
  const d = dir(); writeFileSync(join(d, BACKLOG_FILE), "{kaputt");
  expect(new Backlog(d).list()).toEqual([]);
});

test("Routen: anlegen, ändern, sortieren, löschen und zurückholen", async () => {
  const b = new Backlog(dir());
  const route = backlogRoutes({ backlog: b });
  const call = async (m: string, p: string, body?: unknown) => { const r = await route(...req(m, p, body)); return r ? { status: r.status, body: await r.json() } : null; };
  expect(await call("GET", "/api/snippets")).toBeNull();
  const a = (await call("POST", "/api/backlog", { text: "Idee", project: "web", kind: "claude" }))!.body.item;
  expect((await call("POST", "/api/backlog", { text: " " }))!.status).toBe(400);
  expect((await call("PUT", "/api/backlog/" + a.id, { done: true }))!.body.item.done).toBeGreaterThan(0);
  expect((await call("PUT", "/api/backlog/nix", { done: true }))!.status).toBe(404);
  const second = (await call("POST", "/api/backlog", { text: "Zwei" }))!.body.item;
  expect((await call("POST", "/api/backlog/order", { ids: [a.id, second.id] }))!.body.items.map((x: any) => x.id)).toEqual([a.id, second.id]);
  const del = (await call("DELETE", "/api/backlog/" + a.id))!.body;
  expect(del.index).toBe(0);
  expect((await call("GET", "/api/backlog"))!.body.items.length).toBe(1);
  await call("POST", "/api/backlog/restore", del);
  expect((await call("GET", "/api/backlog"))!.body.items.map((x: any) => x.id)).toEqual([a.id, second.id]);
  expect((await call("PATCH", "/api/backlog/" + a.id))!.status).toBe(404);
});

test("Agent-Schnittstelle: add_backlog_item mit Projekt aus dem Ordner und Bremse wie notify_user", async () => {
  const b = new Backlog(dir());
  const poller: any = { snapshot: { agents: [{ id: "w1:p2", project: "idlegame", cwd: "/src/idlegame-x", status: "working" }] } };
  const route = agentApiRoutes({ poller, settings: () => ({}) as any, pushHub: {} as any, activity: {} as any, limit: new NotifyLimit(10, 60_000),
    backlog: b, backlogLimit: new NotifyLimit(2, 60_000), projectOf: cwd => cwd === "/src/idlegame-x" ? "idlegame" : "" });
  const post = async (body: unknown) => { const r = await route(...req("POST", "/api/agent/backlog", body)); return { status: r.status, body: await r.json() }; };
  expect((await post({ text: "" })).status).toBe(400);
  const r = await post({ text: "Folgeaufgabe: Export testen", cwd: "/src/idlegame-x" });
  expect(r.body).toMatchObject({ ok: true, project: "idlegame" });
  expect(b.list()[0]).toMatchObject({ text: "Folgeaufgabe: Export testen", project: "idlegame", by: "idlegame" });
  // Projekt ausdrücklich genannt, aber kein gültiger Name: Ordner gilt
  expect((await post({ text: "Zwei", project: "../x", cwd: "/anderswo" })).body.project).toBe("");
  expect((await post({ text: "Drei" })).status).toBe(429);
  expect(b.list().length).toBe(2);
});

test("Agent-Schnittstelle: end_session findet den Agent über sein Fenster oder eindeutig über den Ordner", async () => {
  const agents = [
    { id: "w1:p1", project: "app", cwd: "/src/app/sub", home: "/src/app", status: "working" },
    { id: "w1:p2", project: "app", cwd: "/src/app", home: "/src/app", status: "done" },
    { id: "w2:p1", project: "api", cwd: "/src/api", home: "/src/api", status: "working" },
  ];
  expect(callerOf(agents, "w1:p1", "/src/app")?.id).toBe("w1:p1");
  expect(callerOf(agents, "w1:p1", "/src/api")).toBeNull();
  expect(callerOf(agents, "w9:p9", "/src/app")).toBeNull();
  expect(callerOf(agents, "", "/src/api")?.id).toBe("w2:p1");
  expect(callerOf(agents, "", "/src/app")).toBeNull();
  const ended: any[] = [];
  const route = agentApiRoutes({ poller: { snapshot: { agents } } as any, settings: () => ({}) as any, pushHub: {} as any, activity: {} as any, limit: new NotifyLimit(10, 60_000), end: (pane, summary) => ended.push([pane, summary]) });
  const post = async (body: unknown) => { const r = await route(...req("POST", "/api/agent/end", body)); return { status: r.status, body: await r.json() }; };
  expect((await post({ summary: "  ", pane: "w2:p1", cwd: "/src/api" })).status).toBe(400);
  expect((await post({ summary: "fertig", pane: "w2:p1", cwd: "/src/app" })).status).toBe(404);
  expect((await post({ summary: "Fertig:\n  PR gemergt", pane: "w2:p1", cwd: "/src/api" })).body).toEqual({ ok: true, project: "api" });
  expect(ended).toEqual([["w2:p1", "Fertig:\n PR gemergt"]]);
});
