import { test, expect } from "bun:test";
import { EMPTY_STORE, LeadError, GOAL_MAX, cleanStore, setLead, leadAt, propose, decide, claimStart, noteStarted, noteStatus, stopMission, prune, finish as finishPlan, marksOf, rehome, undelivered, markDelivered, trimMissions, noteSummary, type LeadStore } from "../server/lead.ts";
import { ReportBuffer, freshReports, reportItems, endAll } from "../server/leadreports.ts";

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

test("rehome: Leitagent übernimmt nur denselben Ordner in anderer Schreibweise, nie einen anderen; Teilagent bekommt seinen Ordner", () => {
  const p = propose(setLead(EMPTY_STORE, lead, true, 1000), "p1", "Ziel", [T("a")], 2000);
  const s = p.store;
  expect(rehome(s, [{ id: "p1", cwd: "/p/shop" }], 2000)).toBe(s);
  expect(rehome(s, [], 2000)).toBe(s);
  // Anderer Ordner (neuer Agent in der Fenster-ID): nie übernehmen, auch nicht in der Schonfrist
  expect(rehome(s, [{ id: "p1", cwd: "/p/other" }], 2000)).toBe(s);
  // Derselbe Ordner über einen Symlink (same sagt ja): Leitagent und offenes Vorhaben bekommen ihn
  const same = (a: string, b: string) => a.replace("/real", "/p") === b.replace("/real", "/p");
  const r = rehome(s, [{ id: "p1", cwd: "/real/shop" }], 2000, same);
  expect(r.leads[0].cwd).toBe("/real/shop");
  expect(r.missions[0].leadCwd).toBe("/real/shop");
  // Nach der Schonfrist nicht mehr
  expect(rehome(s, [{ id: "p1", cwd: "/real/shop" }], 70_000, same)).toBe(s);
  // Teilagent ohne Ordner: Ordner seines Fensters, sobald es auftaucht, nur aus leer und nur in der Schonfrist
  let c = decide(s, p.mission.id, ["t1"]).store;
  c = noteStarted(claimStart(c, "p1", "t1").store, p.mission.id, "t1", "p2", "", 3000);
  expect(marksOf(c, { id: "p2", home: "/p/a" })).toEqual({});
  expect(noteStatus(c, "p2", "done").report).toBeDefined();
  const filled = rehome(c, [{ id: "p2", cwd: "/p/a" }], 4000);
  expect(filled.missions[0].tasks[0].cwd).toBe("/p/a");
  expect(marksOf(filled, { id: "p2", home: "/p/a/" })).toEqual({ parent: "p1", task: "t1" });
  expect(rehome(c, [{ id: "p2", cwd: "/p/a" }], 3000 + 61_000)).toBe(c);
  expect(rehome(filled, [{ id: "p2", cwd: "/p/x" }], 4000)).toBe(filled);
});

test("leadAt: Rolle nur im eingetragenen Ordner, Schrägstrich am Ende egal", () => {
  const s = setLead(EMPTY_STORE, lead, true, 1000);
  expect(leadAt(s, "p1", "/p/shop/")).toBe(true);
  expect(leadAt(s, "p1", "/p/other")).toBe(false);
  expect(leadAt(s, "p1", "")).toBe(false);
  expect(leadAt(s, "p2", "/p/shop")).toBe(false);
});

test("prune: Teilagent ist weg, wenn in seinem Fenster ein Agent in anderem Ordner läuft; Bericht ended bleibt vermerkt", () => {
  const s = running();
  const r = prune(s, [{ id: "p1", cwd: "/p/shop" }, { id: "p2", cwd: "/p/zzz" }, { id: "p3", cwd: "/p/b/" }], 70_000);
  expect(r.reports.map(x => x.task.id)).toEqual(["t1"]);
  expect(r.store.missions[0].tasks[0]).toMatchObject({ state: "ended", reported: "ended" });
  // Leitagent mit Schrägstrich im Stand bleibt
  expect(r.orphaned).toEqual([]);
});

test("undelivered und markDelivered: vermerkt aber nicht zugestellt kommt nach dem Neustart, zugestellt nie zweimal", () => {
  let s = running();
  const a = noteStatus(s, "p2", "done"); s = a.store;
  // Neustart vor dem Zustellen: über missions.json gelesen ist der Bericht noch offen
  let back = cleanStore(JSON.parse(JSON.stringify(s)));
  expect(undelivered(back).map(r => r.task.id + ":" + r.to)).toEqual(["t1:done"]);
  // Zugestellt: weder nach dem Neustart noch durch den Puffer ein zweites Mal
  s = markDelivered(s, [a.report!]);
  back = cleanStore(JSON.parse(JSON.stringify(s)));
  expect(undelivered(back)).toEqual([]);
  expect(freshReports(back, "p1", [a.report!]).reports).toEqual([]);
  // Arbeitet wieder und wird erneut fertig: neuer Bericht, wieder offen
  s = noteStatus(noteStatus(s, "p2", "working").store, "p2", "done").store;
  expect(undelivered(s).map(r => r.task.id)).toEqual(["t1"]);
  // Beendet (prune): auch ended kommt nach dem Neustart noch
  const p = prune(s, [{ id: "p1", cwd: "/p/shop" }, { id: "p2", cwd: "/p/a" }], 70_000);
  expect(undelivered(p.store).map(r => r.task.id + ":" + r.to)).toEqual(["t1:done", "t2:ended"]);
  // Vorhaben gestoppt: nichts mehr
  expect(undelivered(stopMission(p.store, p.store.missions[0].id).store)).toEqual([]);
});

test("reportItems: scheitert das Fazit, steht der Teilagent mit leeren Zeilen drin; fertig mit Frage wird wartet", async () => {
  let s = running();
  const a = noteStatus(s, "p2", "done"); s = a.store;
  const b = noteStatus(s, "p3", "done"); s = b.store;
  const items = await reportItems([a.report!, b.report!], {
    child: r => ({ id: r.task.pane!, waiting: r.task.id === "t2" }),
    summary: async id => { if (id === "p2") throw new Error("kaputt"); return { lines: ["fertig"], pr_url: "https://x/pr/1" }; },
    question: async () => "Weiter?",
  });
  expect(items.map(i => [i.task.id, i.to, i.lines, i.pr, i.question])).toEqual([["t1", "done", [], undefined, undefined], ["t2", "blocked", ["fertig"], "https://x/pr/1", "Weiter?"]]);
  const gone = await reportItems([a.report!], { child: () => undefined, summary: async () => ({ lines: ["x"] }), question: async () => "q" });
  expect(gone[0].lines).toEqual([]);
});

test("endAll: ein scheiternder Teilagent hält die anderen nicht auf", async () => {
  const ended: string[] = [];
  const failed = await endAll(["p2", "p3", "p4"], async p => { if (p === "p3") throw new Error("weg"); ended.push(p); });
  expect(ended).toEqual(["p2", "p4"]);
  expect(failed).toEqual([{ item: "p3", error: "weg" }]);
});

test("Ziel höchstens 2000 Zeichen, Aufgabe weiter 8000", () => {
  const s = setLead(EMPTY_STORE, lead, true, 1000);
  expect(GOAL_MAX).toBe(2000);
  expect(() => propose(s, "p1", "z".repeat(2001), [T("a")], 2000)).toThrow(LeadError);
  expect(propose(s, "p1", "z".repeat(2000), [{ ...T("a"), task: "x".repeat(8000) }], 2000).mission.goal.length).toBe(2000);
});

test("missions.json wächst nicht: alle offenen, höchstens 50 abgeschlossene oder verwaiste, die neuesten", () => {
  const ms = Array.from({ length: 60 }, (_, i) => ({ id: "m" + i, lead: "p" + i, leadCwd: "/p", project: "x", goal: "g", created: i, state: i % 2 ? "finished" : "orphaned", tasks: [] }));
  const open = { id: "mo", lead: "p99", leadCwd: "/p", project: "x", goal: "g", created: 0, state: "open", tasks: [] };
  const c = cleanStore({ missions: [open, ...ms] });
  expect(c.missions.length).toBe(51);
  expect(c.missions[0].id).toBe("mo");
  expect(c.missions.some(m => m.id === "m9")).toBe(false);
  expect(c.missions.some(m => m.id === "m10")).toBe(true);
  expect(trimMissions(c.missions)).toBe(c.missions);
  // finish hält die Grenze auch ein
  let s: LeadStore = { ...c, leads: [{ pane: "p99", project: "x", cwd: "/p", at: 1 }] };
  s = finishPlan(s, "p99", "fertig").store;
  expect(s.missions.length).toBe(50);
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

test("Bericht mit eigener Kennung: fertig zugestellt, wartet, wieder fertig gibt einen neuen offenen Bericht", () => {
  let s = running();
  const d1 = noteStatus(s, "p2", "done", 5000); s = markDelivered(d1.store, [d1.report!]);
  s = noteStatus(s, "p2", "blocked", 6000).store;
  const d2 = noteStatus(s, "p2", "done", 7000); s = d2.store;
  expect(d2.report).toBeDefined();
  expect(d2.report!.at).not.toBe(d1.report!.at);
  expect(undelivered(s).map(r => r.task.id + ":" + r.to)).toEqual(["t1:done"]);
  expect(freshReports(s, "p1", [d2.report!]).reports.length).toBe(1);
});

test("Älteren Bericht als zugestellt markieren lässt den neueren mit gleichem Status offen; zugestellt nie zweimal, auch nach JSON", () => {
  let s = running();
  const r1 = noteStatus(s, "p2", "done", 5000); s = r1.store;
  s = noteStatus(s, "p2", "working", 5500).store;
  const r2 = noteStatus(s, "p2", "done", 5500); s = r2.store;
  expect(r2.report!.at).toBeGreaterThan(r1.report!.at);
  s = markDelivered(s, [r1.report!]);
  expect(undelivered(s).map(r => r.at)).toEqual([r2.report!.at]);
  expect(freshReports(s, "p1", [r2.report!]).reports.length).toBe(1);
  expect(freshReports(s, "p1", [r1.report!]).reports.length).toBe(0);
  s = markDelivered(s, [r2.report!]);
  const back = cleanStore(JSON.parse(JSON.stringify(s)));
  expect(undelivered(back)).toEqual([]);
  expect(freshReports(back, "p1", [r2.report!]).reports).toEqual([]);
});

test("Teilagent: rehome übernimmt denselben Ordner in anderer Schreibweise; ohne Ordner nach der Schonfrist beendet, einmal berichtet", () => {
  const same = (a: string, b: string) => a.replace("/real", "/p") === b.replace("/real", "/p");
  const p = propose(setLead(EMPTY_STORE, lead, true, 1000), "p1", "Ziel", [T("a")], 2000);
  const ok = decide(p.store, p.mission.id, ["t1"]).store;
  const c = noteStarted(claimStart(ok, "p1", "t1").store, p.mission.id, "t1", "p2", "/p/a", 3000);
  expect(rehome(c, [{ id: "p2", cwd: "/real/a" }], 4000, same).missions[0].tasks[0].cwd).toBe("/real/a");
  expect(rehome(c, [{ id: "p2", cwd: "/p/x" }], 4000, same)).toBe(c);
  expect(rehome(c, [{ id: "p2", cwd: "/real/a" }], 70_000, same)).toBe(c);
  const e = noteStarted(claimStart(ok, "p1", "t1").store, p.mission.id, "t1", "p2", "", 3000);
  const wins = [{ id: "p1", cwd: "/p/shop" }, { id: "p2", cwd: "/p/a" }];
  expect(prune(e, wins, 3000 + 30_000).reports).toEqual([]);
  const gone = prune(e, wins, 3000 + 61_000);
  expect(gone.reports.map(x => x.task.id + ":" + x.to)).toEqual(["t1:ended"]);
  expect(gone.store.missions[0].tasks[0].state).toBe("ended");
  expect(undelivered(gone.store).length).toBe(1);
  expect(prune(gone.store, wins, 3000 + 62_000).reports).toEqual([]);
});

test("reportItems: ein beendeter Teilagent bringt das Fazit aus end_session mit, ohne Fazit bleibt er leer", async () => {
  let s = noteSummary(running(), { id: "p2", home: "/p/a" }, "PR gemergt\nhttps://x/pr/9");
  s = noteStatus(s, "p2", "done").store;
  const p = prune(s, [{ id: "p1", cwd: "/p/shop" }], 70_000);
  const f = freshReports(p.store, "p1", p.reports);
  expect(f.reports.map(r => r.task.id + ":" + r.to)).toEqual(["t1:ended", "t2:ended"]);
  const items = await reportItems(f.reports, { child: () => undefined, summary: async () => ({ lines: ["falsch"] }), question: async () => "q" });
  expect(items.map(i => [i.task.id, i.to, i.lines])).toEqual([["t1", "ended", ["PR gemergt", "https://x/pr/9"]], ["t2", "ended", []]]);
});
