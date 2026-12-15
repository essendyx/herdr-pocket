import { test, expect } from "bun:test";
import { EMPTY_STORE, LeadError, cleanStore, setLead, isLead, propose, decide, awaiting, openMission, claimStart, noteStarted, startFailed, ownChild, childOf, noteStatus, finish, prune, setLimit, stopMission } from "../server/lead.ts";
const lead = { id: "p1", project: "shop", cwd: "/p/shop" };
const T = (project: string, task = "Tests reparieren") => ({ project, kind: "codex", task });
const base = () => setLead(EMPTY_STORE, lead, true, 1000);
const err = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof LeadError ? e.status : -1; } return 0; };

test("propose: nur Leitagents, legt Vorhaben an, zählt gegen das Limit", () => {
  expect(err(() => propose(EMPTY_STORE, "p1", "Ziel", [T("a")], 2000))).toBe(403);
  const r = propose(base(), "p1", "Ziel", [T("a"), T("b")], 2000);
  expect(r.added.map(t => t.id)).toEqual(["t1", "t2"]);
  expect(r.added.every(t => t.state === "proposed")).toBe(true);
  expect(awaiting(openMission(r.store, "p1"))).toBe(true);
  expect(err(() => propose(base(), "p1", "Ziel", [1, 2, 3, 4, 5, 6].map(n => T("p" + n)), 2000))).toBe(409);
  expect(err(() => propose(base(), "p1", "", [T("a")], 2000))).toBe(400);
  expect(err(() => propose(base(), "p1", "Ziel", [], 2000))).toBe(400);
  expect(err(() => propose(base(), "p1", "Ziel", [T("a", "x".repeat(8001))], 2000))).toBe(400);
});
test("propose: neuer Vorschlag ersetzt den offenen, Nachtrag zählt Freigegebenes mit", () => {
  let s = propose(base(), "p1", "Ziel", [T("a"), T("b")], 2000).store;
  const again = propose(s, "p1", "Ziel", [T("c")], 2100);
  expect(again.mission.tasks.map(t => t.id + ":" + t.state)).toEqual(["t1:dropped", "t2:dropped", "t3:proposed"]);
  s = decide(again.store, again.mission.id, ["t3"]).store;
  expect(err(() => propose(setLimit(s, 3), "p1", "Ziel", [T("d"), T("e"), T("f")], 2200))).toBe(409);
});
test("decide: Auswahl freigeben, Rest verwerfen, danach wartet nichts mehr", () => {
  const p = propose(base(), "p1", "Ziel", [T("a"), T("b")], 2000);
  const d = decide(p.store, p.mission.id, ["t2"]);
  expect(d.approved.map(t => t.id)).toEqual(["t2"]); expect(d.dropped.map(t => t.id)).toEqual(["t1"]);
  expect(awaiting(d.mission)).toBe(false);
  expect(err(() => decide(d.store, p.mission.id, ["t1"]))).toBe(409);
  expect(err(() => decide(d.store, "mx", []))).toBe(404);
});
test("claimStart: nur freigegebene, kein zweites Mal, Fehlstart macht sie wieder startbar", () => {
  const p = propose(base(), "p1", "Ziel", [T("a"), T("b")], 2000);
  expect(err(() => claimStart(p.store, "p1", "t1"))).toBe(409);
  let s = decide(p.store, p.mission.id, ["t1"]).store;
  expect(err(() => claimStart(s, "p1", "t2"))).toBe(409);
  expect(err(() => claimStart(s, "p9", "t1"))).toBe(403);
  s = claimStart(s, "p1", "t1").store;
  expect(err(() => claimStart(s, "p1", "t1"))).toBe(409);
  s = startFailed(s, p.mission.id, "t1");
  s = noteStarted(claimStart(s, "p1", "t1").store, p.mission.id, "t1", "c1", "/p/a", 3000);
  expect(childOf(s, "c1")?.task.id).toBe("t1");
  expect(ownChild(s, "p1", "t1").task.pane).toBe("c1"); expect(ownChild(s, "p1", "c1").task.id).toBe("t1");
  expect(err(() => ownChild(s, "p1", "fremd"))).toBe(404);
});
test("Tiefe 1: ein Teilagent kann nicht Leitagent werden und nichts vorschlagen", () => {
  const p = propose(base(), "p1", "Ziel", [T("a")], 2000);
  let s = noteStarted(claimStart(decide(p.store, p.mission.id, ["t1"]).store, "p1", "t1").store, p.mission.id, "t1", "c1", "/p/a", 3000);
  expect(err(() => setLead(s, { id: "c1", project: "a", cwd: "/p/a" }, true, 3100))).toBe(403);
});
test("noteStatus: Bericht bei fertig und wartet, derselbe Stand nie doppelt, arbeitet setzt zurück", () => {
  const p = propose(base(), "p1", "Ziel", [T("a")], 2000);
  let s = noteStarted(claimStart(decide(p.store, p.mission.id, ["t1"]).store, "p1", "t1").store, p.mission.id, "t1", "c1", "/p/a", 3000);
  let r = noteStatus(s, "c1", "done"); expect(r.report?.to).toBe("done"); expect(r.report?.lead).toBe("p1");
  r = noteStatus(r.store, "c1", "done"); expect(r.report).toBeUndefined();
  r = noteStatus(r.store, "c1", "working"); expect(r.report).toBeUndefined();
  r = noteStatus(r.store, "c1", "blocked"); expect(r.report?.to).toBe("blocked");
  expect(noteStatus(s, "fremd", "done").report).toBeUndefined();
});
test("prune: Leitagent weg macht das Vorhaben verwaist, Teilagent weg meldet ended, frische Einträge bleiben", () => {
  const p = propose(base(), "p1", "Ziel", [T("a")], 2000);
  let s = noteStarted(claimStart(decide(p.store, p.mission.id, ["t1"]).store, "p1", "t1").store, p.mission.id, "t1", "c1", "/p/a", 3000);
  const live = [{ id: "p1", cwd: "/p/shop" }, { id: "c1", cwd: "/p/a" }];
  expect(prune(s, live, 100_000).store).toBe(s);
  expect(prune(s, [live[0]], 30_000).reports).toEqual([]);
  const gone = prune(s, [live[0]], 100_000); expect(gone.reports[0].to).toBe("ended"); expect(gone.reports[0].task.state).toBe("ended");
  const orphan = prune(s, [live[1]], 100_000); expect(orphan.orphaned.map(m => m.state)).toEqual(["orphaned"]); expect(isLead(orphan.store, "p1")).toBe(false);
  // Fenster-ID neu vergeben: anderer Ordner zählt als weg
  expect(prune(s, [{ id: "p1", cwd: "/p/anders" }, live[1]], 100_000).orphaned.length).toBe(1);
});
test("finish, stopMission, cleanStore", () => {
  const p = propose(base(), "p1", "Ziel", [T("a")], 2000);
  let s = decide(p.store, p.mission.id, ["t1"]).store;
  const started = noteStarted(claimStart(s, "p1", "t1").store, p.mission.id, "t1", "c1", "/p/a", 3000);
  expect(stopMission(started, p.mission.id).panes).toEqual(["c1"]);
  expect(finish(started, "p1", "Alles erledigt").mission.state).toBe("finished");
  expect(err(() => finish(base(), "p1", "x"))).toBe(404);
  const half = claimStart(s, "p1", "t1").store;
  expect(cleanStore(JSON.parse(JSON.stringify(half))).missions[0].tasks[0].state).toBe("approved");
  expect(cleanStore({ limit: 7, leads: "x", missions: [null, { id: 1 }] })).toEqual({ limit: 5, leads: [], missions: [] });
  expect(err(() => setLimit(s, 4))).toBe(400);
});
