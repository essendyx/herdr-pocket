// Leitagent: ein Agent, den der Nutzer als Leitung startet, schlägt einen Plan aus Teilaufgaben vor; der Nutzer gibt ihn einmal
// frei, danach startet und steuert der Leitagent seine Teilagents selbst. Tiefe 1: ein Teilagent ist nie selbst Leitung.
// Reines Modul: Speichern (mcp-lead.json im Zustandsordner), Fenster starten und Nachrichten kommen von außen.
// Jede Funktion gibt einen neuen Speicher zurück und ändert den übergebenen nie.
import type { Status } from "./model.ts";

export const LEAD_LIMITS = [3, 5, 10]; export const LEAD_LIMIT_DEFAULT = 5;
export class LeadError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export type TaskState = "proposed" | "approved" | "dropped" | "running" | "done" | "ended";
export type Task = { id: string; project: string; kind: string; task: string; title?: string; model?: string; effort?: string; mode?: string; branch?: string; autonomous?: boolean;
  state: TaskState; pane?: string; cwd?: string; startedAt?: number; reported?: string };
export type Mission = { id: string; lead: string; leadCwd: string; project: string; goal: string; created: number; state: "open" | "finished" | "orphaned"; tasks: Task[]; summary?: string };
export type Lead = { pane: string; project: string; cwd: string; at: number };
export type LeadStore = { limit: number; leads: Lead[]; missions: Mission[] };
export type TaskInput = Omit<Task, "id" | "state" | "pane" | "cwd" | "startedAt" | "reported">;
export type Report = { lead: string; leadCwd: string; mission: string; task: Task; to: "done" | "blocked" | "ended" };

export const EMPTY_STORE: LeadStore = { limit: LEAD_LIMIT_DEFAULT, leads: [], missions: [] };

const TEXT_MAX = 8000, SHORT_MAX = 200, TASKS_PER_CALL = 50, GRACE_MS = 60_000;
const TASK_STATES = new Set<string>(["proposed", "approved", "dropped", "running", "done", "ended"]);
const MISSION_STATES = new Set<string>(["open", "finished", "orphaned"]);
const NOT_LEAD = "Only a lead agent can do this. The user starts one with the switch Leitung in the new agent dialog.";

const str = (v: unknown) => typeof v === "string";
const opt = (v: unknown) => (str(v) && v ? (v as string) : undefined);

function cleanTask(x: any): Task | null {
  if (!x || !str(x.id) || !str(x.project) || !str(x.kind) || !str(x.task) || !TASK_STATES.has(x.state)) return null;
  const t: Task = { id: x.id, project: x.project, kind: x.kind, task: x.task, state: x.state };
  for (const k of ["title", "model", "effort", "mode", "branch", "cwd", "reported"] as const) { const v = opt(x[k]); if (v) t[k] = v; }
  if (x.autonomous === true) t.autonomous = true;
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
  return m;
}

export function cleanStore(raw: unknown): LeadStore {
  const r: any = raw && typeof raw === "object" ? raw : {};
  const leads: Lead[] = (Array.isArray(r.leads) ? r.leads : [])
    .filter((x: any) => x && str(x.pane) && x.pane && Number.isFinite(x.at))
    .map((x: any) => ({ pane: x.pane, project: str(x.project) ? x.project : "", cwd: str(x.cwd) ? x.cwd : "", at: x.at }));
  const missions = (Array.isArray(r.missions) ? r.missions : []).map(cleanMission).filter((m: Mission | null): m is Mission => !!m);
  return { limit: LEAD_LIMITS.includes(r.limit) ? r.limit : LEAD_LIMIT_DEFAULT, leads, missions };
}

export function setLimit(s: LeadStore, n: number): LeadStore {
  if (!LEAD_LIMITS.includes(n)) throw new LeadError(400, "limit must be one of " + LEAD_LIMITS.join(", "));
  return { ...s, limit: n };
}

export const isLead = (s: LeadStore, pane: string) => s.leads.some(l => l.pane === pane);
export const openMission = (s: LeadStore, leadPane: string) => s.missions.find(m => m.lead === leadPane && m.state === "open");
export const awaiting = (m: Mission | undefined) => !!m && m.state === "open" && m.tasks.some(t => t.state === "proposed");
const live = (t: Task) => t.state === "running" || t.state === "done";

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
    return { ...s, leads: rest, missions: s.missions.map(m => m.lead === a.id && m.state === "open" ? { ...m, state: "orphaned" as const } : m) };
  }
  if (childOf(s, a.id)) throw new LeadError(403, "A child agent of a mission cannot be a lead agent itself.");
  return { ...s, leads: [...rest, { pane: a.id, project: a.project, cwd: a.cwd, at: now }] };
}

export function propose(s: LeadStore, leadPane: string, goal: string, tasks: TaskInput[], now: number): { store: LeadStore; mission: Mission; added: Task[] } {
  needLead(s, leadPane);
  if (childOf(s, leadPane)) throw new LeadError(403, "A child agent cannot propose a plan.");
  const g = typeof goal === "string" ? goal.trim() : "";
  if (!g || g.length > TEXT_MAX) throw new LeadError(400, "goal is required (at most " + TEXT_MAX + " characters)");
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > TASKS_PER_CALL) throw new LeadError(400, "tasks: give between 1 and " + TASKS_PER_CALL + " sub-tasks");
  for (const t of tasks) {
    if (!t || !str(t.project) || !t.project.trim() || !str(t.kind) || !t.kind.trim() || !str(t.task) || !t.task.trim()) throw new LeadError(400, "each task needs project, kind and task");
    if (t.task.length > TEXT_MAX) throw new LeadError(400, "task text is too long (at most " + TEXT_MAX + " characters)");
    for (const k of ["project", "kind", "title", "model", "effort", "mode", "branch"] as const)
      if (t[k] !== undefined && (!str(t[k]) || t[k]!.length > SHORT_MAX)) throw new LeadError(400, k + " is invalid or too long");
  }
  const lead = s.leads.find(l => l.pane === leadPane)!;
  const old = openMission(s, leadPane);
  const mission0: Mission = old ?? { id: "m" + now.toString(36), lead: leadPane, leadCwd: lead.cwd, project: lead.project, goal: g, created: now, state: "open", tasks: [] };
  // Was noch auf eine Entscheidung wartet, ersetzt der neue Vorschlag
  const kept = mission0.tasks.map(t => t.state === "proposed" ? { ...t, state: "dropped" as const } : t);
  const counted = kept.filter(t => t.state !== "dropped").length;
  if (counted + tasks.length > s.limit)
    throw new LeadError(409, "Too many sub-tasks: " + counted + " already planned or running plus " + tasks.length + " new is more than the limit of " + s.limit + ".");
  let n = kept.length;
  const added: Task[] = tasks.map(t => {
    const task: Task = { id: "t" + ++n, project: t.project, kind: t.kind, task: t.task, state: "proposed" };
    for (const k of ["title", "model", "effort", "mode", "branch"] as const) { const v = opt(t[k]); if (v) task[k] = v; }
    if (t.autonomous === true) task.autonomous = true;
    return task;
  });
  const mission: Mission = { ...mission0, goal: g, tasks: [...kept, ...added] };
  const store = old ? putMission(s, mission) : { ...s, missions: [...s.missions, mission] };
  return { store, mission, added };
}

export function decide(s: LeadStore, missionId: string, approve: string[]): { store: LeadStore; mission: Mission; approved: Task[]; dropped: Task[] } {
  const m = s.missions.find(x => x.id === missionId);
  if (!m) throw new LeadError(404, "Unknown mission " + missionId);
  if (m.state !== "open" || !m.tasks.some(t => t.state === "proposed")) throw new LeadError(409, "Nothing is waiting for a decision.");
  const approved: Task[] = [], dropped: Task[] = [];
  const tasks = m.tasks.map(t => {
    if (t.state !== "proposed") return t;
    const n: Task = { ...t, state: approve.includes(t.id) ? "approved" : "dropped" };
    (n.state === "approved" ? approved : dropped).push(n);
    return n;
  });
  const mission = { ...m, tasks };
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

export function noteStatus(s: LeadStore, pane: string, to: Status): { store: LeadStore; report?: Report } {
  const c = childOf(s, pane);
  if (!c) return { store: s };
  const { mission, task } = c;
  if (to === "working") {
    if (task.state !== "done" && !task.reported) return { store: s };
    const { reported, ...rest } = task;
    return { store: putTask(s, mission, { ...rest, state: "running" }).store };
  }
  if (to !== "done" && to !== "blocked") return { store: s };
  if (task.reported === to) return { store: s };
  const next: Task = { ...task, state: to === "done" ? "done" : task.state, reported: to };
  return { store: putTask(s, mission, next).store, report: { lead: mission.lead, leadCwd: mission.leadCwd, mission: mission.id, task: next, to } };
}

export function finish(s: LeadStore, leadPane: string, summary: string): { store: LeadStore; mission: Mission } {
  needLead(s, leadPane);
  const m = needOpen(s, leadPane);
  const mission: Mission = { ...m, state: "finished", summary: String(summary ?? "").slice(0, TEXT_MAX) };
  return { store: putMission(s, mission), mission };
}

// Abbruch durch den Nutzer: Fenster der laufenden Teilagents zurückgeben, der Rest ist erledigt oder verworfen
export function stopMission(s: LeadStore, missionId: string): { store: LeadStore; mission: Mission; panes: string[] } {
  const m = s.missions.find(x => x.id === missionId);
  if (!m) throw new LeadError(404, "Unknown mission " + missionId);
  const panes = m.tasks.filter(t => live(t) && t.pane).map(t => t.pane!);
  const tasks = m.tasks.map(t => live(t) ? { ...t, state: "ended" as const } : t.state === "proposed" || t.state === "approved" ? { ...t, state: "dropped" as const } : t);
  const mission: Mission = { ...m, state: "finished", tasks };
  return { store: putMission(s, mission), mission, panes };
}

// Verschwundene Fenster nachziehen. Frische Einträge (unter einer Minute) bleiben, bis das Fenster im Stand auftaucht.
export function prune(s: LeadStore, liveWins: { id: string; cwd: string }[], now: number): { store: LeadStore; orphaned: Mission[]; reports: Report[] } {
  const cwdOf = new Map(liveWins.map(w => [w.id, w.cwd]));
  const goneLeads = s.leads.filter(l => now - l.at > GRACE_MS && cwdOf.get(l.pane) !== l.cwd).map(l => l.pane);
  const orphaned: Mission[] = [], reports: Report[] = [];
  let changed = goneLeads.length > 0;
  const missions = s.missions.map(m => {
    let cur = m;
    if (cur.state === "open" && goneLeads.includes(cur.lead)) { cur = { ...cur, state: "orphaned" }; orphaned.push(cur); }
    if (cur.state !== "open") return cur;
    const tasks = cur.tasks.map(t => {
      if (!live(t) || !t.pane || cwdOf.has(t.pane) || now - (t.startedAt ?? 0) <= GRACE_MS) return t;
      const ended: Task = { ...t, state: "ended" };
      reports.push({ lead: cur.lead, leadCwd: cur.leadCwd, mission: cur.id, task: ended, to: "ended" });
      return ended;
    });
    if (tasks.some((t, i) => t !== cur.tasks[i])) { changed = true; cur = { ...cur, tasks }; }
    return cur;
  });
  if (!changed) return { store: s, orphaned, reports };
  return { store: { ...s, leads: s.leads.filter(l => !goneLeads.includes(l.pane)), missions }, orphaned, reports };
}

// Für die Oberfläche: Marken eines Agents (Leitung samt wartendem Plan, Teil eines Vorhabens). home: fester Ordner des
// Fensters; passt er nicht zum eingetragenen, hat ein anderer Agent die Fenster-ID bekommen und es gibt keine Marke.
export function marksOf(s: LeadStore, a: { id: string; home: string }): { lead?: true; leadPlan?: { mission: string; count: number }; parent?: string; task?: string } {
  const out: { lead?: true; leadPlan?: { mission: string; count: number }; parent?: string; task?: string } = {};
  if (s.leads.some(l => l.pane === a.id && l.cwd === a.home)) {
    out.lead = true;
    const m = openMission(s, a.id);
    if (m && awaiting(m)) out.leadPlan = { mission: m.id, count: m.tasks.filter(t => t.state === "proposed").length };
  }
  const c = childOf(s, a.id);
  if (c && (!c.task.cwd || c.task.cwd === a.home)) { out.parent = c.mission.lead; out.task = c.task.id; }
  return out;
}

// Ordner frisch eingetragener Leitagents aus dem Stand übernehmen: beim Start steht nur der Startordner fest, herdr meldet
// den festen Ordner des Fensters erst danach. Nach der Schonfrist zählt ein anderer Ordner als anderer Agent (prune).
export function rehome(s: LeadStore, liveWins: { id: string; cwd: string }[], now: number): LeadStore {
  const cwdOf = new Map(liveWins.map(w => [w.id, w.cwd]));
  const fix = (l: Lead) => now - l.at <= GRACE_MS && cwdOf.has(l.pane) && !!cwdOf.get(l.pane) && cwdOf.get(l.pane) !== l.cwd;
  if (!s.leads.some(fix)) return s;
  return { ...s, leads: s.leads.map(l => fix(l) ? { ...l, cwd: cwdOf.get(l.pane)! } : l) };
}
