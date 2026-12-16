import { test, expect } from "bun:test";
import { missionsRoutes, publicMission, type MissionsDeps, type PublicMission } from "../server/routes/missions.ts";
import { LeadError, type Mission } from "../server/lead.ts";

// Nachgebaute Abhängigkeiten, schreiben die Aufrufe mit
function setup() {
  const seen: any[][] = [];
  const m: PublicMission = { id: "m1", lead: "p1", project: "shop", goal: "Ziel", state: "open", awaiting: true, cost: null,
    tasks: [{ id: "t1", project: "a", kind: "codex", task: "x", state: "proposed" }] };
  const d: MissionsDeps = {
    list: () => ({ limit: 5, limits: [3, 5, 10], missions: [m] }),
    decide: async (id, approve, note, shown) => { seen.push(shown === undefined ? ["decide", id, approve, note] : ["decide", id, approve, note, shown]); if (id !== "m1") throw new LeadError(404, "Unknown mission " + id); },
    stop: async id => { seen.push(["stop", id]); if (id !== "m1") throw new LeadError(404, "Unknown mission " + id); },
    setLimit: n => { seen.push(["limit", n]); },
  };
  const routes = missionsRoutes(d);
  const call = (method: string, path: string, body?: unknown) => routes(new Request("http://127.0.0.1" + path, { method, body: body === undefined ? undefined : JSON.stringify(body) }), new URL("http://127.0.0.1" + path));
  return { seen, call, m };
}

test("GET /api/missions liefert Limit und offene Vorhaben", async () => {
  const { call, m } = setup();
  const r = (await call("GET", "/api/missions"))!;
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ limit: 5, limits: [3, 5, 10], missions: [m] });
});

test("decide: Auswahl und Hinweis kommen an, Hinweis auf 2000 Zeichen gekürzt, ungültige Auswahl 400", async () => {
  const { call, seen } = setup();
  const r = (await call("POST", "/api/missions/m1/decide", { approve: ["t1"], note: "ohne Deployment" }))!;
  expect(r.status).toBe(200); expect(seen.at(-1)).toEqual(["decide", "m1", ["t1"], "ohne Deployment"]);
  await call("POST", "/api/missions/m1/decide", { approve: [], note: "x".repeat(2500) });
  expect(seen.at(-1)![3].length).toBe(2000);
  await call("POST", "/api/missions/m1/decide", { approve: [] });
  expect(seen.at(-1)).toEqual(["decide", "m1", [], ""]);
  const n = seen.length;
  expect((await call("POST", "/api/missions/m1/decide", { approve: "t1" }))!.status).toBe(400);
  expect((await call("POST", "/api/missions/m1/decide", { approve: [1] }))!.status).toBe(400);
  expect((await call("POST", "/api/missions/m1/decide", { approve: ["t1"], note: 5 }))!.status).toBe(400);
  expect(seen.length).toBe(n);
});

test("LeadError wird zu Status und Text, fremde Pfade geben null zurück", async () => {
  const { call, seen } = setup();
  const r = (await call("POST", "/api/missions/mx/stop"))!;
  expect(r.status).toBe(404); expect((await r.json()).error).toBe("Unknown mission mx");
  expect((await call("POST", "/api/missions/m1/stop"))!.status).toBe(200);
  expect(seen.at(-1)).toEqual(["stop", "m1"]);
  expect(await call("GET", "/api/agents")).toBeNull();
  expect(await call("GET", "/api/missionsx")).toBeNull();
  expect((await call("DELETE", "/api/missions/m1"))!.status).toBe(404);
});

test("PUT /api/missions/limit: nur 3, 5 oder 10", async () => {
  const { call, seen } = setup();
  const r = (await call("PUT", "/api/missions/limit", { limit: 10 }))!;
  expect(r.status).toBe(200); expect(await r.json()).toEqual({ limit: 10 });
  expect(seen.at(-1)).toEqual(["limit", 10]);
  for (const v of [4, "5", null, 0]) expect((await call("PUT", "/api/missions/limit", { limit: v }))!.status).toBe(400);
  expect(seen.length).toBe(1);
});

test("publicMission: Felder für die Oberfläche, Zustand des Fensters nur bei gestarteten Teilaufgaben", () => {
  const m: Mission = { id: "m1", lead: "p1", leadCwd: "/p/shop", project: "shop", goal: "Ziel", created: 1, state: "open", tasks: [
    { id: "t1", project: "a", kind: "agy", task: "x", title: "Titel", model: "m", effort: "high", mode: "plan", branch: "b", autonomous: true, state: "running", pane: "p2", cwd: "/p/a", startedAt: 5, reported: "done" },
    { id: "t2", project: "b", kind: "codex", task: "y", state: "proposed" },
    { id: "t3", project: "c", kind: "codex", task: "z", state: "ended", pane: "p3", cwd: "/p/c" },
  ] };
  const asked: string[] = [];
  // statusOf prüft den Ordner: p3 trägt inzwischen einen anderen Agent, darf aber gar nicht erst gefragt werden
  const p = publicMission(m, (pane, cwd) => { asked.push(pane + ":" + cwd); return pane === "p2" && cwd === "/p/a" ? "blocked" : pane === "p3" ? "working" : undefined; });
  expect(p).toEqual({ id: "m1", lead: "p1", project: "shop", goal: "Ziel", state: "open", awaiting: true, cost: null, tasks: [
    { id: "t1", project: "a", kind: "agy", task: "x", title: "Titel", model: "m", effort: "high", mode: "plan", branch: "b", autonomous: true, state: "running", agent: "p2", status: "blocked" },
    { id: "t2", project: "b", kind: "codex", task: "y", state: "proposed" },
    { id: "t3", project: "c", kind: "codex", task: "z", state: "ended" },
  ] });
  expect(asked).toEqual(["p2:/p/a"]);
});

test("decide: shown (was die Karte zeigte) kommt mit, ohne bleibt es wie bisher, keine Liste aus Texten gibt 400", async () => {
  const { call, seen } = setup();
  expect((await call("POST", "/api/missions/m1/decide", { approve: [], shown: ["t1"] }))!.status).toBe(200);
  expect(seen.at(-1)).toEqual(["decide", "m1", [], "", ["t1"]]);
  const n = seen.length;
  for (const bad of ["t1", [1], null, {}]) {
    const r = (await call("POST", "/api/missions/m1/decide", { approve: [], shown: bad }))!;
    expect(r.status).toBe(400); expect((await r.json()).error).toBe("Angezeigte Teilaufgaben müssen eine Liste sein");
  }
  expect(seen.length).toBe(n);
});
