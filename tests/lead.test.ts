import { test, expect } from "bun:test";
import { EMPTY_STORE, LeadError, cleanStore, setLead, isLead, propose, decide, awaiting, openMission, claimStart, noteStarted, startFailed, ownChild, childOf, noteStatus, finish, prune, setLimit, stopMission, leadBusy, noteSummary, resultChild, startedNote, noteStopped } from "../server/lead.ts";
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

// Leitagent p1 mit gestartetem Teilagent c1 (t1) und freigegebenem t2
function started() {
  const p = propose(base(), "p1", "Ziel", [T("a"), T("b")], 2000);
  const s = noteStarted(claimStart(decide(p.store, p.mission.id, ["t1", "t2"]).store, "p1", "t1").store, p.mission.id, "t1", "c1", "/p/a", 3000);
  return { s, id: p.mission.id };
}
test("decide: veraltete Auswahl (Plan neu vorgeschlagen) gibt 409 und lässt den Speicher unverändert, keine Liste gibt 400", () => {
  const first = propose(base(), "p1", "Ziel", [T("a")], 2000);
  const again = propose(first.store, "p1", "Ziel", [T("b"), T("c")], 2100);
  const before = JSON.stringify(again.store);
  let e: any; try { decide(again.store, again.mission.id, ["t1"]); } catch (x) { e = x; }
  expect(e).toBeInstanceOf(LeadError); expect(e.status).toBe(409); expect(e.message).toBe("Der Plan hat sich geändert, bitte neu ansehen");
  expect(JSON.stringify(again.store)).toBe(before);
  expect(err(() => decide(again.store, again.mission.id, ["t2", "t9"]))).toBe(409);
  expect(err(() => decide(again.store, again.mission.id, "t2" as any))).toBe(400);
  expect(err(() => decide(again.store, again.mission.id, [2] as any))).toBe(400);
  // Alles ablehnen bleibt erlaubt
  expect(decide(again.store, again.mission.id, []).dropped.map(t => t.id)).toEqual(["t2", "t3"]);
});
test("propose: IDs folgen der höchsten Endung, auch wenn eine Teilaufgabe beim Lesen wegfiel", () => {
  const p = propose(base(), "p1", "Ziel", [T("a"), T("b"), T("c")], 2000);
  const raw = JSON.parse(JSON.stringify(decide(p.store, p.mission.id, ["t1", "t2", "t3"]).store));
  raw.missions[0].tasks[1].kind = 5;
  const s = cleanStore(raw);
  expect(s.missions[0].tasks.map(t => t.id)).toEqual(["t1", "t3"]);
  expect(propose(s, "p1", "Ziel", [T("d")], 2100).added.map(t => t.id)).toEqual(["t4"]);
});
test("stopMission: nur offene Vorhaben, sonst 409 mit deutschem Text", () => {
  const { s, id } = started();
  const orphan = setLead(s, lead, false, 4000);
  let e: any; try { stopMission(orphan, id); } catch (x) { e = x; }
  expect(e?.status).toBe(409); expect(e?.message).toBe("Das Vorhaben läuft nicht mehr");
  expect(err(() => stopMission(stopMission(s, id).store, id))).toBe(409);
  expect(stopMission(s, id).panes).toEqual(["c1"]);
});
test("leadBusy: Leitagent mit offenem Vorhaben und laufender Teilagent bleiben, andere nicht", () => {
  const { s } = started();
  expect(leadBusy(s, { id: "p1", home: "/p/shop" })).toBe(true);
  expect(leadBusy(s, { id: "c1", home: "/p/a" })).toBe(true);
  expect(leadBusy(s, { id: "x9", home: "/p/a" })).toBe(false);
  expect(leadBusy(noteStatus(s, "c1", "done").store, { id: "c1", home: "/p/a" })).toBe(false);
  expect(leadBusy(base(), { id: "p1", home: "/p/shop" })).toBe(false);
});
test("leadBusy: ein fremder Agent in einer neu vergebenen Fenster-ID (anderer Ordner) zählt nicht", () => {
  const { s } = started();
  expect(leadBusy(s, { id: "p1", home: "/p/anders" })).toBe(false);
  expect(leadBusy(s, { id: "c1", home: "/p/anders" })).toBe(false);
  expect(leadBusy(s, { id: "c1", home: "" })).toBe(false);
  expect(leadBusy(s, { id: "c1", home: "/p/a/" })).toBe(true);
});
test("noteStopped: vom Leitagent gestoppt meldet weder beendet noch Zustände beim Beenden, vom Nutzer gestoppt schon", () => {
  const { s, id } = started();
  const live = [{ id: "p1", cwd: "/p/shop" }];
  // Nutzer beendet den Teilagent in der App: Bericht "ended"
  expect(prune(s, live, 100_000).reports.map(r => r.to)).toEqual(["ended"]);
  // Leitagent stoppt ihn selbst: Teilaufgabe endet ohne Bericht
  const own = noteStopped(s, id, "t1", true);
  expect(noteStatus(own, "c1", "done").report).toBeUndefined();
  const gone = prune(own, live, 100_000);
  expect(gone.reports).toEqual([]);
  expect(gone.store.missions[0].tasks[0].state).toBe("ended");
  // Beenden gescheitert: Marke wieder weg, Berichte wie vorher
  const back = noteStopped(own, id, "t1", false);
  expect(back.missions[0].tasks[0]).toEqual(s.missions[0].tasks[0]);
  expect(prune(back, live, 100_000).reports.map(r => r.to)).toEqual(["ended"]);
  // Übersteht das Lesen von missions.json
  expect(prune(cleanStore(JSON.parse(JSON.stringify(own))), live, 100_000).reports).toEqual([]);
});
test("noteSummary: Fazit von end_session nur für einen Teilagent im eigenen Ordner, auf 600 Zeichen gekürzt, übersteht das Lesen", () => {
  const { s } = started();
  expect(noteSummary(s, { id: "c1", home: "/p/x" }, "Fazit")).toBe(s);
  expect(noteSummary(s, { id: "zz", home: "/p/a" }, "Fazit")).toBe(s);
  const n = noteSummary(s, { id: "c1", home: "/p/a/" }, "y".repeat(700));
  expect(n.missions[0].tasks[0].summary).toHaveLength(600);
  expect(cleanStore(JSON.parse(JSON.stringify(n))).missions[0].tasks[0].summary).toHaveLength(600);
  expect(s.missions[0].tasks[0].summary).toBeUndefined();
});
test("resultChild: gestartete Teilaufgaben des eigenen offenen Vorhabens, Fenster-ID nur solange sie läuft, Aufgaben-ID auch danach", () => {
  const { s } = started();
  expect(resultChild(s, "p1", "c1").task.id).toBe("t1");
  expect(resultChild(s, "p1", "t1").task.pane).toBe("c1");
  // nicht gestartet (nur freigegeben) oder fremd: 404
  expect(err(() => resultChild(s, "p1", "t2"))).toBe(404);
  expect(err(() => resultChild(s, "p9", "t1"))).toBe(403);
  const ended = prune(s, [{ id: "p1", cwd: "/p/shop" }], 100_000).store;
  expect(ended.missions[0].tasks[0].state).toBe("ended");
  expect(resultChild(ended, "p1", "t1").task.state).toBe("ended");
  expect(err(() => resultChild(ended, "p1", "c1"))).toBe(404);
  // message und stop bleiben auf laufende beschränkt
  expect(err(() => ownChild(ended, "p1", "t1"))).toBe(404);
  // abgeschlossenes Vorhaben: nichts mehr
  expect(err(() => resultChild(finish(s, "p1", "x").store, "p1", "t1"))).toBe(404);
});
test("startedNote: Aktivität nennt Teilaufgabe, Art, Projekt und den Anfang des Zusatzkontexts", () => {
  expect(startedNote("t1", "codex", "shop", "")).toBe("Teilaufgabe t1 gestartet: codex in shop");
  const n = startedNote("t1", "codex", "shop", "k".repeat(400));
  expect(n.startsWith("Teilaufgabe t1 gestartet: codex in shop\n\nZusatz: ")).toBe(true);
  expect(n.endsWith("k".repeat(300))).toBe(true); expect(n).not.toContain("k".repeat(301));
});
