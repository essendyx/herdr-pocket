import { test, expect } from "bun:test";
import { EMPTY_STORE, setLead, propose, decide, claimStart, noteStarted, noteStatus, stopMission, marksOf, rehome, type LeadStore } from "../server/lead.ts";
import { ReportBuffer, freshReports } from "../server/leadreports.ts";

const lead = { id: "p1", project: "shop", cwd: "/p/shop" };
const T = (project: string) => ({ project, kind: "codex", task: "x" });
// Leitagent p1 mit zwei gestarteten Teilagents p2 (t1) und p3 (t2)
function running(): LeadStore {
  const p = propose(setLead(EMPTY_STORE, lead, true, 1000), "p1", "Ziel", [T("a"), T("b"), T("c")], 2000);
  let s = decide(p.store, p.mission.id, ["t1", "t2"]).store;
  s = claimStart(s, "p1", "t1").store; s = noteStarted(s, p.mission.id, "t1", "p2", "/p/a", 3000);
  s = claimStart(s, "p1", "t2").store; s = noteStarted(s, p.mission.id, "t2", "p3", "/p/b", 3000);
  return s;
}

test("marksOf: Leitung mit wartendem Plan, Teil von, nur bei passendem Ordner", () => {
  const p = propose(setLead(EMPTY_STORE, lead, true, 1000), "p1", "Ziel", [T("a"), T("b")], 2000);
  expect(marksOf(p.store, { id: "p1", home: "/p/shop" })).toEqual({ lead: true, leadPlan: { mission: p.mission.id, count: 2 } });
  // Neuer Agent im selben Fenster, anderer Ordner: keine Marke
  expect(marksOf(p.store, { id: "p1", home: "/p/other" })).toEqual({});
  const s = running();
  expect(marksOf(s, { id: "p1", home: "/p/shop" })).toEqual({ lead: true });
  expect(marksOf(s, { id: "p2", home: "/p/a" })).toEqual({ parent: "p1", task: "t1" });
  expect(marksOf(s, { id: "p2", home: "/p/x" })).toEqual({});
  expect(marksOf(s, { id: "p9", home: "/p/a" })).toEqual({});
});

test("rehome: frisch eingetragener Leitagent übernimmt den Ordner aus dem Stand, alte und unveränderte bleiben", () => {
  const s = setLead(EMPTY_STORE, lead, true, 1000);
  expect(rehome(s, [{ id: "p1", cwd: "/p/shop" }], 2000)).toBe(s);
  expect(rehome(s, [], 2000)).toBe(s);
  expect(rehome(s, [{ id: "p1", cwd: "/real/shop" }], 2000).leads[0]).toEqual({ ...s.leads[0], cwd: "/real/shop" });
  // Nach einer Minute zählt ein anderer Ordner als anderer Agent (prune trägt ihn aus)
  expect(rehome(s, [{ id: "p1", cwd: "/real/shop" }], 70_000)).toBe(s);
});

test("freshReports: letzter Stand je Teilaufgabe, wieder arbeitende fallen raus, offene zählen", () => {
  let s = running();
  const a = noteStatus(s, "p2", "done"); s = a.store;
  const b = noteStatus(s, "p3", "blocked"); s = b.store;
  let f = freshReports(s, "p1", [a.report!, b.report!]);
  expect(f.reports.map(r => r.task.id + ":" + r.to)).toEqual(["t1:done", "t2:blocked"]);
  expect(f.open).toBe(1);
  // t2 arbeitet wieder: sein Bericht gilt nicht mehr
  s = noteStatus(s, "p3", "working").store;
  f = freshReports(s, "p1", [a.report!, b.report!]);
  expect(f.reports.map(r => r.task.id)).toEqual(["t1"]);
  expect(f.open).toBe(1);
  // Vorhaben gestoppt: nichts mehr zustellen
  s = stopMission(s, s.missions[0].id).store;
  expect(freshReports(s, "p1", [a.report!]).reports).toEqual([]);
});

test("ReportBuffer: sammelt je Leitagent 30 s, je Teilaufgabe der letzte Bericht, eine Zustellung", () => {
  const timers: { f: () => void; ms: number; cleared?: boolean }[] = [];
  const sent: any[][] = [];
  const buf = new ReportBuffer((l, cwd, rs) => { sent.push([l, cwd, rs.map(r => r.task.id + ":" + r.to)]); }, 30_000,
    { set: (f, ms) => { const t = { f, ms }; timers.push(t); return t; }, clear: t => { (t as any).cleared = true; } });
  let s = running();
  const r1 = noteStatus(s, "p2", "done"); s = r1.store;
  const r2 = noteStatus(s, "p3", "done"); s = r2.store;
  const r3 = noteStatus(noteStatus(s, "p2", "working").store, "p2", "done");
  buf.add(r1.report!); buf.add(r2.report!); buf.add(r3.report!);
  expect(timers.length).toBe(1); expect(timers[0].ms).toBe(30_000);
  expect(buf.pending("p1")).toBe(2);
  timers[0].f();
  expect(sent).toEqual([["p1", "/p/shop", ["t2:done", "t1:done"]]]);
  expect(buf.pending("p1")).toBe(0);
  // Neuer Bericht danach: neue Uhr
  buf.add(r1.report!);
  expect(timers.length).toBe(2);
  // Anderer Leitagent im selben Fenster (anderer Ordner): alter Puffer verworfen
  buf.add({ ...r2.report!, leadCwd: "/p/other" });
  expect(timers[1].cleared).toBe(true);
  expect(buf.pending("p1")).toBe(1);
  buf.drop("p1");
  expect(timers[2].cleared).toBe(true);
  expect(buf.pending("p1")).toBe(0);
});
