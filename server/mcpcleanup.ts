// Aufräumen für die Fernsteuerung (MCP-Werkzeug close_finished_agents) und das automatische Aufräumen nach Leerlauf
// (Einstellungen, Fernsteuerung): erledigte Agents beenden. Beendete Agents landen mit ihrer Sitzung in der Liste
// "Beendet" (server/history.ts) und lassen sich dort fortsetzen; ihre Arbeit im Ordner bleibt unberührt.
// Reines Modul: welche Agents gehen und warum die anderen bleiben.

export type CleanCand = {
  id: string; project: string; kind: string; title: string; status: string; waiting: boolean; queued: number;
  idleSince: number;            // seit wann nichts mehr passiert (Statuswechsel oder letzte Nachricht, das Spätere)
  origin?: string;
};
export type CleanOpts = { now: number; minIdleMs: number; includeIdle: boolean; onlyMcp: boolean; project?: string };
export type CleanPick = { close: CleanCand[]; keep: { a: CleanCand; why: string }[] };

// Erledigt heißt: fertig gemeldet (mit includeIdle auch untätig ohne Auftrag), wartet auf nichts und niemanden, keine
// Nachricht in der Warteschlange, und seit minIdleMs ruhig. Was arbeitet, fragt oder wartet, bleibt immer.
export function pickCleanup(agents: CleanCand[], o: CleanOpts): CleanPick {
  const out: CleanPick = { close: [], keep: [] };
  for (const a of agents) {
    if (o.project && a.project.toLowerCase() !== o.project.toLowerCase()) continue;
    const why =
      a.waiting || a.status === "blocked" ? "waits for the user" :
      a.status === "working" ? "is working" :
      a.queued > 0 ? `has ${a.queued} queued message${a.queued === 1 ? "" : "s"}` :
      a.status === "idle" && !o.includeIdle ? "idle, not finished (include_idle closes it too)" :
      a.status !== "done" && a.status !== "idle" ? "status " + a.status :
      o.onlyMcp && a.origin !== "mcp" ? "not started via remote control" :
      o.now - a.idleSince < o.minIdleMs ? `active ${Math.max(0, Math.round((o.now - a.idleSince) / 60_000))} min ago` : "";
    if (why) out.keep.push({ a, why }); else out.close.push(a);
  }
  return out;
}

// Automatisches Aufräumen: Leerlauf in Stunden (0 = aus) und ob nur per Fernsteuerung gestartete Agents
export const AUTO_CLOSE_HOURS = [0, 1, 3, 6, 12, 24];
export type AutoClose = { hours: number; scope: "mcp" | "all" };
export function autoCloseOf(raw: any): AutoClose {
  const h = Number(raw?.hours);
  return { hours: AUTO_CLOSE_HOURS.includes(h) ? h : 0, scope: raw?.scope === "all" ? "all" : "mcp" };
}
// Für das automatische Aufräumen gilt nur "fertig" (untätig ohne Auftrag bleibt, das legt höchstens das Schlafen weg)
export function autoPick(agents: CleanCand[], ac: AutoClose, now: number): CleanCand[] {
  if (!ac.hours) return [];
  return pickCleanup(agents, { now, minIdleMs: ac.hours * 3_600_000, includeIdle: false, onlyMcp: ac.scope === "mcp" }).close;
}
