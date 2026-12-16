// Leitagent: ein Agent, den der Nutzer als Leitung startet, schlägt einen Plan aus Teilaufgaben vor; der Nutzer gibt ihn einmal
// frei, danach startet und steuert der Leitagent seine Teilagents selbst. Tiefe 1: ein Teilagent ist nie selbst Leitung.
// Reines Modul: Speichern (missions.json im Zustandsordner), Fenster starten und Nachrichten kommen von außen.
// Jede Funktion gibt einen neuen Speicher zurück und ändert den übergebenen nie.
import type { Status } from "./model.ts";

export const LEAD_LIMITS = [3, 5, 10]; export const LEAD_LIMIT_DEFAULT = 5;
export class LeadError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export type TaskState = "proposed" | "approved" | "dropped" | "running" | "done" | "ended";
export type Task = { id: string; project: string; kind: string; task: string; title?: string; model?: string; effort?: string; mode?: string; branch?: string; autonomous?: boolean;
  state: TaskState; pane?: string; cwd?: string; startedAt?: number; reported?: string; reportedAt?: number; delivered?: number;
  // summary: Fazit, das der Teilagent end_session mitgab (fremder Text, höchstens SUMMARY_MAX Zeichen)
  // stopped: Marke älterer Versionen (stop_agent des Leitagents vor dem Beenden), wird nur noch gelesen: endet ohne Bericht
  summary?: string; stopped?: true };
// seq: höchste je vergebene Endung einer Teilaufgaben-ID (t7: 7). Ersetzte Vorschläge verschwinden, ihre IDs dürfen trotzdem
// nie wiederkommen, sonst passte der Schlüssel einer offenen Karte zu einem anderen Plan. Fehlt in älteren Dateien.
export type Mission = { id: string; lead: string; leadCwd: string; project: string; goal: string; created: number; state: "open" | "finished" | "orphaned"; tasks: Task[]; summary?: string; seq?: number };
export type Lead = { pane: string; project: string; cwd: string; at: number };
export type LeadStore = { limit: number; leads: Lead[]; missions: Mission[] };
export type TaskInput = Omit<Task, "id" | "state" | "pane" | "cwd" | "startedAt" | "reported" | "reportedAt" | "delivered" | "summary" | "stopped">;
// at: Kennung des Berichts (Zeit, zu der er vermerkt wurde, je Teilaufgabe streng steigend); delivered der Teilaufgabe nennt die zugestellte
export type Report = { lead: string; leadCwd: string; mission: string; task: Task; to: "done" | "blocked" | "ended"; at: number };

export const EMPTY_STORE: LeadStore = { limit: LEAD_LIMIT_DEFAULT, leads: [], missions: [] };

const TEXT_MAX = 8000, SHORT_MAX = 200, TASKS_PER_CALL = 50, GRACE_MS = 60_000;
export const GOAL_MAX = 2000, SUMMARY_MAX = 600;
// Abgeschlossene und verwaiste Vorhaben: nur die neuesten bleiben in missions.json, offene immer
export const KEEP_CLOSED = 50;
// Vom Nutzer abgelehnte Teilaufgaben: je Vorhaben nur die neuesten
export const KEEP_DROPPED = 20;
const TASK_STATES = new Set<string>(["proposed", "approved", "dropped", "running", "done", "ended"]);
const MISSION_STATES = new Set<string>(["open", "finished", "orphaned"]);
// Texte für die Oberfläche (decide, stopMission) auf Deutsch, übersetzt in web/lang-en.js; Texte für Agents englisch
const PLAN_CHANGED = "Der Plan hat sich geändert, bitte neu ansehen";
const NO_MISSION = "Vorhaben nicht gefunden";
const NOT_LEAD = "Only a lead agent can do this. The user starts one with the switch Leitung in the new agent dialog.";

const str = (v: unknown) => typeof v === "string";
const opt = (v: unknown) => (str(v) && v ? (v as string) : undefined);

function cleanTask(x: any): Task | null {
  if (!x || !str(x.id) || !str(x.project) || !str(x.kind) || !str(x.task) || !TASK_STATES.has(x.state)) return null;
  const t: Task = { id: x.id, project: x.project, kind: x.kind, task: x.task, state: x.state };
  for (const k of ["title", "model", "effort", "mode", "branch", "cwd", "reported"] as const) { const v = opt(x[k]); if (v) t[k] = v; }
  for (const k of ["reportedAt", "delivered"] as const) if (Number.isFinite(x[k])) t[k] = x[k];
  if (opt(x.summary)) t.summary = x.summary.slice(0, SUMMARY_MAX);
  if (x.autonomous === true) t.autonomous = true;
  if (x.stopped === true) t.stopped = true;
  if (str(x.pane) && x.pane) t.pane = x.pane;
  if (Number.isFinite(x.startedAt)) t.startedAt = x.startedAt;
  // Ohne Fenster kann nichts laufen: der Start ist nicht angekommen, die Teilaufgabe bleibt startbar
  if (t.state === "running" && !t.pane) { t.state = "approved"; delete t.startedAt; }
  return t;
}

function cleanMission(x: any): Mission | null {
  if (!x || !str(x.id) || !str(x.lead) || !str(x.leadCwd) || !str(x.project) || !str(x.goal) || !Number.isFinite(x.created) || !MISSION_STATES.has(x.state) || !Array.isArray(x.tasks)) return null;
  const m: Mission = { id: x.id, lead: x.lead, leadCwd: x.leadCwd, project: x.project, goal: x.goal, created: x.created, state: x.state,
    tasks: x.tasks.map(cleanTask).filter((t: Task | null): t is Task => !!t) };
  if (str(x.summary)) m.summary = x.summary;
  if (Number.isInteger(x.seq) && x.seq > 0) m.seq = x.seq;
  return m;
}

export function cleanStore(raw: unknown): LeadStore {
  const r: any = raw && typeof raw === "object" ? raw : {};
  const leads: Lead[] = (Array.isArray(r.leads) ? r.leads : [])
    .filter((x: any) => x && str(x.pane) && x.pane && Number.isFinite(x.at))
    .map((x: any) => ({ pane: x.pane, project: str(x.project) ? x.project : "", cwd: str(x.cwd) ? x.cwd : "", at: x.at }));
  const missions = (Array.isArray(r.missions) ? r.missions : []).map(cleanMission).filter((m: Mission | null): m is Mission => !!m);
  return { limit: LEAD_LIMITS.includes(r.limit) ? r.limit : LEAD_LIMIT_DEFAULT, leads, missions: trimMissions(missions) };
}

export function setLimit(s: LeadStore, n: number): LeadStore {
  if (!LEAD_LIMITS.includes(n)) throw new LeadError(400, "limit must be one of " + LEAD_LIMITS.join(", "));
  return { ...s, limit: n };
}

export const isLead = (s: LeadStore, pane: string) => s.leads.some(l => l.pane === pane);
// Derselbe Ordner wie in der Warteschlange: nur ein abschließender Schrägstrich zählt nicht
export function sameDir(a: string, b: string): boolean {
  const n = (x: string) => x.length > 1 ? x.replace(/\/+$/, "") : x;
  return n(a) === n(b);
}
// Leitagent nur im eigenen Ordner: ein neuer Agent mit der Fenster-ID eines früheren erbt die Rolle nicht
export const leadAt = (s: LeadStore, pane: string, home: string) => !!home && s.leads.some(l => l.pane === pane && sameDir(l.cwd, home));
// Offene Vorhaben alle, von den übrigen die KEEP_CLOSED neuesten
export function trimMissions(ms: Mission[]): Mission[] {
  const closed = ms.filter(m => m.state !== "open");
  if (closed.length <= KEEP_CLOSED) return ms;
  const keep = new Set(closed.sort((a, b) => b.created - a.created).slice(0, KEEP_CLOSED));
  return ms.filter(m => m.state === "open" || keep.has(m));
}
export const openMission = (s: LeadStore, leadPane: string) => s.missions.find(m => m.lead === leadPane && m.state === "open");
export const awaiting = (m: Mission | undefined) => !!m && m.state === "open" && m.tasks.some(t => t.state === "proposed");
const live = (t: Task) => t.state === "running" || t.state === "done";
// Für die Oberfläche: läuft der Teilagent der Teilaufgabe noch (gestartet, nicht beendet)
export const isLive = live;

export function childOf(s: LeadStore, pane: string): { mission: Mission; task: Task } | undefined {
  for (const mission of s.missions) {
    if (mission.state !== "open") continue;
    const task = mission.tasks.find(t => t.pane === pane && live(t));
    if (task) return { mission, task };
  }
  return undefined;
}

// Austausch eines Vorhabens (und optional einer Teilaufgabe) im neuen Speicher
const putMission = (s: LeadStore, m: Mission): LeadStore => ({ ...s, missions: s.missions.map(x => x.id === m.id ? m : x) });
const putTask = (s: LeadStore, m: Mission, t: Task): { store: LeadStore; mission: Mission; task: Task } => {
  const mission = { ...m, tasks: m.tasks.map(x => x.id === t.id ? t : x) };
  return { store: putMission(s, mission), mission, task: t };
};
function needLead(s: LeadStore, pane: string) {
  if (!isLead(s, pane)) throw new LeadError(403, NOT_LEAD);
}
function needOpen(s: LeadStore, leadPane: string): Mission {
  const m = openMission(s, leadPane);
  if (!m) throw new LeadError(404, "No open mission. Propose a plan first.");
  return m;
}

export function setLead(s: LeadStore, a: { id: string; project: string; cwd: string }, on: boolean, now: number): LeadStore {
  const rest = s.leads.filter(l => l.pane !== a.id);
  if (!on) {
    // Ohne Leitung bleibt ein offenes Vorhaben nicht stehen
    return { ...s, leads: rest, missions: trimMissions(s.missions.map(m => m.lead === a.id && m.state === "open" ? { ...m, state: "orphaned" as const } : m)) };
  }
  if (childOf(s, a.id)) throw new LeadError(403, "A child agent of a mission cannot be a lead agent itself.");
  return { ...s, leads: [...rest, { pane: a.id, project: a.project, cwd: a.cwd, at: now }] };
}

// Fremder Text für die Karte: Unicode-Richtungssteuerzeichen weg (sie drehen den sichtbaren Text um), mehr als eine
// Leerzeile hintereinander wird zu einer (sonst stünde die eigentliche Anweisung hinter "Mehr")
const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g;
export const cleanText = (v: string) => v.replace(BIDI, "").replace(/\n(?:[ \t\r]*\n){2,}/g, "\n\n");
const cleanIn = <T>(v: T): T => (str(v) ? cleanText(v as string) as T : v);

// Vom Nutzer abgelehnte über KEEP_DROPPED hinaus fallen weg (die ältesten zuerst, neue stehen hinten)
function trimDropped(tasks: Task[]): Task[] {
  const dropped = tasks.filter(t => t.state === "dropped");
  if (dropped.length <= KEEP_DROPPED) return tasks;
  const gone = new Set(dropped.slice(0, dropped.length - KEEP_DROPPED));
  return tasks.filter(t => !gone.has(t));
}
const idNum = (t: Task) => Number(/^t(\d+)$/.exec(t.id)?.[1] ?? 0);

export function propose(s: LeadStore, leadPane: string, goal: string, tasks0: TaskInput[], now: number): { store: LeadStore; mission: Mission; added: Task[] } {
  needLead(s, leadPane);
  if (childOf(s, leadPane)) throw new LeadError(403, "A child agent cannot propose a plan.");
  const g = typeof goal === "string" ? cleanText(goal).trim() : "";
  if (!g || g.length > GOAL_MAX) throw new LeadError(400, "goal is required (at most " + GOAL_MAX + " characters)");
  if (!Array.isArray(tasks0) || !tasks0.length || tasks0.length > TASKS_PER_CALL) throw new LeadError(400, "tasks: give between 1 and " + TASKS_PER_CALL + " sub-tasks");
  const tasks = tasks0.map(t => t && typeof t === "object" ? { ...t, task: cleanIn(t.task), title: cleanIn(t.title) } : t);
  for (const t of tasks) {
    if (!t || !str(t.project) || !t.project.trim() || !str(t.kind) || !t.kind.trim() || !str(t.task) || !t.task.trim()) throw new LeadError(400, "each task needs project, kind and task");
    if (t.task.length > TEXT_MAX) throw new LeadError(400, "task text is too long (at most " + TEXT_MAX + " characters)");
    for (const k of ["project", "kind", "title", "model", "effort", "mode", "branch"] as const)
      if (t[k] !== undefined && (!str(t[k]) || t[k]!.length > SHORT_MAX)) throw new LeadError(400, k + " is invalid or too long");
  }
  const lead = s.leads.find(l => l.pane === leadPane)!;
  const old = openMission(s, leadPane);
  const mission0: Mission = old ?? { id: "m" + now.toString(36), lead: leadPane, leadCwd: lead.cwd, project: lead.project, goal: g, created: now, state: "open", tasks: [] };
  // Was noch auf eine Entscheidung wartet, ersetzt der neue Vorschlag: es fällt weg (der Nutzer hat es nie abgelehnt)
  const kept = mission0.tasks.filter(t => t.state !== "proposed");
  const counted = kept.filter(t => t.state !== "dropped").length;
  if (counted + tasks.length > s.limit)
    throw new LeadError(409, "Too many sub-tasks: " + counted + " already planned or running plus " + tasks.length + " new is more than the limit of " + s.limit + ".");
  // Zähler oder höchste Endung (auch der ersetzten) plus eins: fiel eine Teilaufgabe weg, entstünde sonst eine doppelte ID
  let n = Math.max(0, mission0.seq ?? 0, ...mission0.tasks.map(idNum));
  const added: Task[] = tasks.map(t => {
    const task: Task = { id: "t" + ++n, project: t.project, kind: t.kind, task: t.task, state: "proposed" };
    for (const k of ["title", "model", "effort", "mode", "branch"] as const) { const v = opt(t[k]); if (v) task[k] = v; }
    if (t.autonomous === true) task.autonomous = true;
    return task;
  });
  const mission: Mission = { ...mission0, goal: g, tasks: [...kept, ...added], seq: n };
  const store = old ? putMission(s, mission) : { ...s, missions: [...s.missions, mission] };
  return { store, mission, added };
}

// shown: IDs der vorgeschlagenen Teilaufgaben, die die Karte beim Tippen zeigte. Fehlt die Angabe, gilt das wie bisher;
// sonst muss es genau die Menge der gerade vorgeschlagenen sein, damit eine veraltete Karte keinen Plan freigibt oder
// ablehnt, den sie nie gezeigt hat.
export function checkShown(m: Mission, shown: string[] | undefined): void {
  if (shown === undefined) return;
  const now = m.tasks.filter(t => t.state === "proposed").map(t => t.id);
  const set = new Set(shown);
  if (set.size !== shown.length || set.size !== now.length || now.some(id => !set.has(id))) throw new LeadError(409, PLAN_CHANGED);
}

export function decide(s: LeadStore, missionId: string, approve: string[], shown?: string[]): { store: LeadStore; mission: Mission; approved: Task[]; dropped: Task[] } {
  const m = s.missions.find(x => x.id === missionId);
  if (!m) throw new LeadError(404, NO_MISSION);
  if (m.state !== "open" || !m.tasks.some(t => t.state === "proposed")) throw new LeadError(409, "Kein Plan wartet auf eine Entscheidung");
  if (!Array.isArray(approve) || !approve.every(str)) throw new LeadError(400, "Auswahl muss eine Liste von Teilaufgaben sein");
  checkShown(m, shown);
  // Eine ID, die gerade nicht zur Entscheidung steht: die Karte zeigt einen älteren Plan, nichts ändern
  if (approve.some(id => !m.tasks.some(t => t.id === id && t.state === "proposed"))) throw new LeadError(409, PLAN_CHANGED);
  const approved: Task[] = [], dropped: Task[] = [];
  const tasks = m.tasks.map(t => {
    if (t.state !== "proposed") return t;
    const n: Task = { ...t, state: approve.includes(t.id) ? "approved" : "dropped" };
    (n.state === "approved" ? approved : dropped).push(n);
    return n;
  });
  const mission = { ...m, tasks: trimDropped(tasks) };
  return { store: putMission(s, mission), mission, approved, dropped };
}

export function claimStart(s: LeadStore, leadPane: string, taskId: string): { store: LeadStore; mission: Mission; task: Task } {
  needLead(s, leadPane);
  const m = needOpen(s, leadPane);
  const t = m.tasks.find(x => x.id === taskId);
  if (!t) throw new LeadError(404, "Unknown sub-task " + taskId);
  if (t.state !== "approved") throw new LeadError(409, "Sub-task " + taskId + " is " + t.state + ", only approved sub-tasks can be started.");
  return putTask(s, m, { ...t, state: "running" });
}

function change(s: LeadStore, missionId: string, taskId: string, f: (t: Task) => Task): LeadStore {
  const m = s.missions.find(x => x.id === missionId);
  const t = m?.tasks.find(x => x.id === taskId);
  return m && t ? putTask(s, m, f(t)).store : s;
}

export const noteStarted = (s: LeadStore, missionId: string, taskId: string, pane: string, cwd: string, now: number): LeadStore =>
  change(s, missionId, taskId, t => ({ ...t, state: "running", pane, cwd, startedAt: now }));

export const startFailed = (s: LeadStore, missionId: string, taskId: string): LeadStore =>
  change(s, missionId, taskId, t => {
    const { pane, cwd, startedAt, ...rest } = t;
    return { ...rest, state: "approved" };
  });

// key: Teilaufgabe (t2) oder Fenster-ID; nur eigene, gestartete Teilagents des offenen Vorhabens
export function ownChild(s: LeadStore, leadPane: string, key: string): { mission: Mission; task: Task } {
  needLead(s, leadPane);
  const mission = needOpen(s, leadPane);
  const task = mission.tasks.find(t => live(t) && (t.id === key || t.pane === key));
  if (!task) throw new LeadError(404, "No running sub-task or agent " + key + " in your mission.");
  return { mission, task };
}

// agent_result: jede gestartete Teilaufgabe des eigenen offenen Vorhabens. Über die Aufgaben-ID (t1) auch nach ihrem Ende
// (dann gilt das gespeicherte Fazit), über die Fenster-ID nur, solange sie läuft (die ID kann neu vergeben sein).
export function resultChild(s: LeadStore, leadPane: string, key: string): { mission: Mission; task: Task } {
  needLead(s, leadPane);
  const mission = needOpen(s, leadPane);
  const task = mission.tasks.find(t => !!t.pane && (live(t) || t.state === "ended") && (t.id === key || (live(t) && t.pane === key)));
  if (!task) throw new LeadError(404, "No started sub-task or running agent " + key + " in your mission.");
  return { mission, task };
}

// end_session eines Teilagents: Fazit an seiner Teilaufgabe vermerken (nur im eigenen Ordner, sonst ist es ein anderer Agent)
export function noteSummary(s: LeadStore, a: { id: string; home: string }, summary: string): LeadStore {
  const c = childOf(s, a.id);
  const text = String(summary ?? "").trim().slice(0, SUMMARY_MAX);
  if (!c || !text || !c.task.cwd || !a.home || !sameDir(c.task.cwd, a.home)) return s;
  return putTask(s, c.mission, { ...c.task, summary: text }).store;
}

// Kennung eines neuen Berichts: jetzt, mindestens eins nach der vorigen derselben Teilaufgabe
const nextAt = (t: Task, now: number) => Math.max(now, (t.reportedAt ?? 0) + 1);

export function noteStatus(s: LeadStore, pane: string, to: Status, now = Date.now()): { store: LeadStore; report?: Report } {
  const c = childOf(s, pane);
  if (!c) return { store: s };
  const { mission, task } = c;
  // Vom Leitagent gestoppt: Zustände beim Beenden meldet niemand, er weiß es schon
  if (task.stopped) return { store: s };
  if (to === "working") {
    if (task.state !== "done" && !task.reported) return { store: s };
    const { reported, ...rest } = task;
    return { store: putTask(s, mission, { ...rest, state: "running" }).store };
  }
  if (to !== "done" && to !== "blocked") return { store: s };
  if (task.reported === to) return { store: s };
  const at = nextAt(task, now);
  const next: Task = { ...task, state: to === "done" ? "done" : task.state, reported: to, reportedAt: at };
  return { store: putTask(s, mission, next).store, report: { lead: mission.lead, leadCwd: mission.leadCwd, mission: mission.id, task: next, to, at } };
}

export function finish(s: LeadStore, leadPane: string, summary: string): { store: LeadStore; mission: Mission } {
  needLead(s, leadPane);
  const m = needOpen(s, leadPane);
  const mission: Mission = { ...m, state: "finished", summary: String(summary ?? "").slice(0, TEXT_MAX) };
  const store = putMission(s, mission);
  return { store: { ...store, missions: trimMissions(store.missions) }, mission };
}

// Abbruch durch den Nutzer: Fenster der laufenden Teilagents zurückgeben, der Rest ist erledigt oder verworfen
export function stopMission(s: LeadStore, missionId: string): { store: LeadStore; mission: Mission; panes: string[] } {
  const m = s.missions.find(x => x.id === missionId);
  if (!m) throw new LeadError(404, NO_MISSION);
  // Abgeschlossen oder verwaist: die Fenster-IDs der Teilaufgaben können längst anderen Agents gehören
  if (m.state !== "open") throw new LeadError(409, "Das Vorhaben läuft nicht mehr");
  const panes = m.tasks.filter(t => live(t) && t.pane).map(t => t.pane!);
  const tasks = m.tasks.map(t => live(t) ? { ...t, state: "ended" as const } : t.state === "proposed" || t.state === "approved" ? { ...t, state: "dropped" as const } : t);
  const mission: Mission = { ...m, state: "finished", tasks: trimDropped(tasks) };
  const store = putMission(s, mission);
  return { store: { ...store, missions: trimMissions(store.missions) }, mission, panes };
}

// Verschwundene Fenster nachziehen. Frische Einträge (unter einer Minute) bleiben, bis das Fenster im Stand auftaucht.
export function prune(s: LeadStore, liveWins: { id: string; cwd: string }[], now: number): { store: LeadStore; orphaned: Mission[]; reports: Report[] } {
  const cwdOf = new Map(liveWins.map(w => [w.id, w.cwd]));
  const goneLeads = s.leads.filter(l => now - l.at > GRACE_MS && !(cwdOf.has(l.pane) && sameDir(cwdOf.get(l.pane)!, l.cwd))).map(l => l.pane);
  const orphaned: Mission[] = [], reports: Report[] = [];
  let changed = goneLeads.length > 0;
  const missions = s.missions.map(m => {
    let cur = m;
    if (cur.state === "open" && goneLeads.includes(cur.lead)) { cur = { ...cur, state: "orphaned" }; orphaned.push(cur); }
    if (cur.state !== "open") return cur;
    const tasks = cur.tasks.map(t => {
      // Weg ist der Teilagent nach der Schonfrist, wenn sein Fenster fehlt, darin ein Agent in einem anderen Ordner läuft
      // oder sein Ordner immer noch unbekannt ist (sonst hinge die Teilaufgabe für immer)
      const here = !!t.pane && !!t.cwd && cwdOf.has(t.pane) && sameDir(cwdOf.get(t.pane)!, t.cwd);
      if (!live(t) || !t.pane || here || now - (t.startedAt ?? 0) <= GRACE_MS) return t;
      if (t.stopped) return { ...t, state: "ended" as const };
      const at = nextAt(t, now);
      const ended: Task = { ...t, state: "ended", reported: "ended", reportedAt: at };
      reports.push({ lead: cur.lead, leadCwd: cur.leadCwd, mission: cur.id, task: ended, to: "ended", at });
      return ended;
    });
    if (tasks.some((t, i) => t !== cur.tasks[i])) { changed = true; cur = { ...cur, tasks }; }
    return cur;
  });
  if (!changed) return { store: s, orphaned, reports };
  return { store: { ...s, leads: s.leads.filter(l => !goneLeads.includes(l.pane)), missions: orphaned.length ? trimMissions(missions) : missions }, orphaned, reports };
}

// Nicht schlafen legen und nicht automatisch aufräumen: Leitagent mit offenem Vorhaben (wartet auf Berichte) und
// laufender Teilagent, sonst verwaist das Vorhaben oder ein Bericht fehlt
// Ordner wie bei marksOf: ein anderer Agent in einer neu vergebenen Fenster-ID zählt nicht
export function leadBusy(s: LeadStore, a: { id: string; home: string }): boolean {
  if (leadAt(s, a.id, a.home) && openMission(s, a.id)) return true;
  const c = childOf(s, a.id);
  return !!c && c.task.state === "running" && !!c.task.cwd && !!a.home && sameDir(c.task.cwd, a.home);
}

// stop_agent des Leitagents hat den Teilagent beendet: Teilaufgabe sofort "beendet", ohne Bericht, der Leitagent weiß es
// schon. before: die Teilaufgabe vor dem Stopp. Berichte, die erst während des Stopps entstanden (Fenster weg, Zustand beim
// Beenden), entfallen, ebenso ein offener "wartet" (die Frage gibt es nicht mehr); ein vorher vermerktes "fertig" wird
// weiter zugestellt. Beendet der Nutzer den Teilagent in der App, kommt der Bericht "beendet" wie bisher (prune).
export const stoppedByLead = (s: LeadStore, missionId: string, taskId: string, before: Task): LeadStore =>
  change(s, missionId, taskId, t => {
    const { stopped, ...rest } = t;
    const out: Task = { ...rest, state: "ended" };
    if (out.reportedAt === undefined || out.delivered === out.reportedAt) return out;
    if (before.reported === "done" && before.reportedAt !== undefined) return { ...out, reported: "done", reportedAt: before.reportedAt };
    return { ...out, delivered: out.reportedAt };
  });

// Eintrag der Aktivität beim Start einer Teilaufgabe; der Zusatzkontext ist nicht freigegebener Text, sein Anfang steht mit drin
export function startedNote(id: string, kind: string, project: string, context: string): string {
  const head = "Teilaufgabe " + id + " gestartet: " + kind + " in " + project;
  const c = context.trim();
  return c ? head + "\n\nZusatz: " + c.slice(0, 300) : head;
}

// Für die Oberfläche: Marken eines Agents (Leitung samt wartendem Plan, Teil eines Vorhabens). home: fester Ordner des
// Fensters; passt er nicht zum eingetragenen, hat ein anderer Agent die Fenster-ID bekommen und es gibt keine Marke.
// Ein Teilagent ohne bekannten Ordner (Fenster noch nicht im Stand) bekommt noch keine.
export function marksOf(s: LeadStore, a: { id: string; home: string }): { lead?: true; leadPlan?: { mission: string; count: number }; parent?: string; task?: string } {
  const out: { lead?: true; leadPlan?: { mission: string; count: number }; parent?: string; task?: string } = {};
  if (leadAt(s, a.id, a.home)) {
    out.lead = true;
    const m = openMission(s, a.id);
    if (m && awaiting(m)) out.leadPlan = { mission: m.id, count: m.tasks.filter(t => t.state === "proposed").length };
  }
  const c = childOf(s, a.id);
  if (c && c.task.cwd && sameDir(c.task.cwd, a.home)) { out.parent = c.mission.lead; out.task = c.task.id; }
  return out;
}

// Ordner aus dem Stand übernehmen, nur innerhalb der Schonfrist (60 s):
// - Leitagent: startNewAgent kennt nur den Startordner, herdr meldet den festen Ordner des Fensters erst danach und kann ihn
//   anders schreiben (Projektordner über einen Symlink, abschließender Schrägstrich). same sagt, ob beides derselbe Ordner ist;
//   ein anderer Ordner wird nie übernommen. Offene Vorhaben dieses Leitagents bekommen denselben Ordner (leadCwd).
// - Teilagent: ohne Ordner (Start ohne Angabe) der Ordner seines Fensters, sobald es auftaucht; mit Ordner wie beim
//   Leitagent nur derselbe in anderer Schreibweise.
export function rehome(s: LeadStore, liveWins: { id: string; cwd: string }[], now: number, same: (a: string, b: string) => boolean = sameDir): LeadStore {
  const cwdOf = new Map(liveWins.filter(w => w.cwd).map(w => [w.id, w.cwd]));
  const moved = new Map<string, string>();
  for (const l of s.leads) {
    const c = cwdOf.get(l.pane);
    if (c && now - l.at <= GRACE_MS && c !== l.cwd && same(l.cwd, c)) moved.set(l.pane, c);
  }
  const fill = (t: Task) => { const c = t.pane ? cwdOf.get(t.pane) : undefined;
    return live(t) && !!c && now - (t.startedAt ?? 0) <= GRACE_MS && (!t.cwd || (c !== t.cwd && same(t.cwd, c))); };
  if (!moved.size && !s.missions.some(m => m.state === "open" && m.tasks.some(fill))) return s;
  return { ...s, leads: s.leads.map(l => moved.has(l.pane) ? { ...l, cwd: moved.get(l.pane)! } : l),
    missions: s.missions.map(m => {
      if (m.state !== "open") return m;
      const leadCwd = moved.has(m.lead) && same(m.leadCwd, moved.get(m.lead)!) ? moved.get(m.lead)! : m.leadCwd;
      const tasks = m.tasks.some(fill) ? m.tasks.map(t => fill(t) ? { ...t, cwd: cwdOf.get(t.pane!)! } : t) : m.tasks;
      return leadCwd === m.leadCwd && tasks === m.tasks ? m : { ...m, leadCwd, tasks };
    }) };
}

// Vermerkt, aber nicht zugestellt (die App startete neu, bevor der Puffer rausging): diese Berichte noch einmal
export function undelivered(s: LeadStore): Report[] {
  const out: Report[] = [];
  for (const m of s.missions) {
    if (m.state !== "open") continue;
    for (const t of m.tasks) {
      const to = t.reported;
      if ((to !== "done" && to !== "blocked" && to !== "ended") || t.reportedAt === undefined || t.delivered === t.reportedAt) continue;
      // "fertig" oder "wartet" gilt, solange der Teilagent läuft; "fertig" auch nach einem Stopp durch den Leitagent (stoppedByLead)
      if (to === "ended" ? t.state !== "ended" : !live(t) && t.state !== "ended") continue;
      out.push({ lead: m.lead, leadCwd: m.leadCwd, mission: m.id, task: t, to, at: t.reportedAt });
    }
  }
  return out;
}

// Nach dem Zustellen: delivered = Kennung des zugestellten Berichts, nur wenn er noch der aktuelle ist (ein neuerer bleibt offen)
export function markDelivered(s: LeadStore, rs: Report[]): LeadStore {
  let out = s;
  for (const r of rs) out = change(out, r.mission, r.task.id, t => t.reportedAt === r.at ? { ...t, delivered: r.at } : t);
  return out;
}
