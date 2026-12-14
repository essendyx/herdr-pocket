// Tagesübersicht für die Fernsteuerung (MCP-Werkzeug daily_overview): welche Agents an einem Tag gestartet wurden, welche
// fertig sind (fertig gemeldet oder beendet), welche hängen oder auf den Nutzer warten, was gerade arbeitet, und was die
// Arbeit gekostet hat. Reines Modul: die Fakten kommen von außen (laufende Agents, ehemalige Agents, Startzeiten).

export type DayAgent = {
  id: string; project: string; kind: string; title: string; status: string; waiting: boolean;
  started: number | null; lastActive: number | null; stalledSince: number | null; origin?: string;
};
export type DayEnded = { project: string; kind: string; title: string; started: number | null; endedAt: number; origin?: string; session?: string | null };
export type DayFacts = { running: DayAgent[]; ended: DayEnded[] };

// Startzeiten: erstes Auftauchen eines Fensters, sobald bekannt auch je Sitzung (überlebt so das Ende des Fensters)
export type Starts = { panes: Record<string, number>; sessions: Record<string, number> };
export const EMPTY_STARTS: Starts = { panes: {}, sessions: {} };
const KEEP_MS = 14 * 86_400_000;

export function cleanStarts(raw: any): Starts {
  const out: Starts = { panes: {}, sessions: {} };
  for (const k of ["panes", "sessions"] as const) {
    for (const [id, t] of Object.entries<any>(raw?.[k] || {})) if (typeof id === "string" && Number.isFinite(t)) out[k][id] = t;
  }
  return out;
}

// Nach jedem Stand von herdr: neue Fenster mit jetzt vormerken, Sitzungen übernehmen, Fenster ohne Agent vergessen
// (die Sitzung behält die Zeit), Altes nach 14 Tagen. Gibt dasselbe Objekt zurück, wenn sich nichts ändert.
// first: beim ersten Stand nach dem Start der App sind die Fenster nicht neu, ihre Startzeit ist unbekannt (null)
export function syncStarts(s: Starts, agents: { id: string; sessionId: string | null }[], now: number, first = false): Starts {
  let changed = false;
  const panes: Record<string, number> = {}, sessions = { ...s.sessions };
  for (const a of agents) {
    let t = s.panes[a.id];
    if (t === undefined) { t = first ? 0 : now; changed = true; }
    panes[a.id] = t;
    if (a.sessionId && sessions[a.sessionId] === undefined && t) { sessions[a.sessionId] = t; changed = true; }
  }
  if (Object.keys(s.panes).some(id => panes[id] === undefined)) changed = true;
  for (const [sid, t] of Object.entries(sessions)) if (now - t > KEEP_MS) { delete sessions[sid]; changed = true; }
  return changed ? { panes, sessions } : s;
}

export function startOf(s: Starts, a: { id?: string; sessionId?: string | null }): number | null {
  const t = (a.sessionId && s.sessions[a.sessionId]) || (a.id && s.panes[a.id]) || 0;
  return t || null;
}

const iso = (t: number | null | undefined) => (t ? new Date(t).toISOString() : undefined);
const mins = (now: number, t: number | null) => (t ? Math.max(0, Math.round((now - t) / 60_000)) : undefined);
const short = (a: { project: string; kind: string; title: string }) => ({ project: a.project, kind: a.kind, title: a.title && a.title !== a.project ? a.title : undefined });

// Die Übersicht eines Tages [from, to): Listen je Zustand und Zahlen dazu. Kosten hängt der Aufrufer an.
export function dayOverview(f: DayFacts, from: number, to: number, now: number) {
  const inDay = (t: number | null | undefined) => !!t && t >= from && t < to;
  const isToday = now >= from && now < to;
  const started = [
    ...f.running.filter(a => inDay(a.started)).map(a => ({ ...short(a), agent: a.id, state: a.waiting ? "waiting" : a.status, started_at: iso(a.started), started_via: a.origin })),
    ...f.ended.filter(e => inDay(e.started)).map(e => ({ ...short(e), state: "ended", started_at: iso(e.started), ended_at: iso(e.endedAt), started_via: e.origin })),
  ].sort((x, y) => String(x.started_at).localeCompare(String(y.started_at)));
  const finished = [
    ...f.ended.filter(e => inDay(e.endedAt)).map(e => ({ ...short(e), state: "ended", at: iso(e.endedAt), started_via: e.origin })),
    ...f.running.filter(a => a.status === "done" && !a.waiting && inDay(a.lastActive)).map(a => ({ ...short(a), agent: a.id, state: "done", at: iso(a.lastActive), started_via: a.origin })),
  ];
  const stuck = isToday ? [
    ...f.running.filter(a => a.waiting).map(a => ({ ...short(a), agent: a.id, reason: "waits for the user (question or approval)", minutes: mins(now, a.lastActive) })),
    ...f.running.filter(a => !a.waiting && a.stalledSince).map(a => ({ ...short(a), agent: a.id, reason: "seems stuck: working, but nothing changes", minutes: mins(now, a.stalledSince) })),
  ] : [];
  const working = isToday ? f.running.filter(a => a.status === "working" && !a.waiting && !a.stalledSince).map(a => ({ ...short(a), agent: a.id, since_minutes: mins(now, a.lastActive) })) : [];
  return {
    counts: { started: started.length, finished: finished.length, stuck: stuck.length, working: working.length, running_now: f.running.length },
    started, finished, stuck, working,
  };
}
