// Herkunft der Agents und ehemalige Agents. Reines Modul ohne Dateizugriff: Laden und Speichern kommen von außen
// (origins.json, history.json, history-live.json im Zustandsordner).
//
// Herkunft: Agents, die über die Fernsteuerung (MCP, start_agent) gestartet wurden, tragen origin "mcp", vom Leitagent gestartete origin "lead". Gemerkt wird
// das je Fenster (sofort nach dem Start, die Sitzung ist da noch unbekannt) und je Sitzung, sobald sie bekannt ist:
// so behält ein schlafen gelegter, fortgesetzter oder ehemaliger Agent seine Herkunft.
//
// Ehemalige Agents: verschwindet ein Agent aus herdr (geschlossen, beendet, Neustart der VM), landet er mit Projekt,
// Titel, Ordner und Sitzung in der Liste. Die App zeigt sie unter "Beendet" und kann die Sitzung fortsetzen.

export type Origin = "mcp" | "lead";
export const ORIGINS: readonly Origin[] = ["mcp", "lead"];

export type PaneOrigin = { origin: Origin; at: number; sid: string | null; seen: boolean };
export type Origins = { panes: Record<string, PaneOrigin>; sessions: Record<string, { origin: Origin; at: number }> };
export const EMPTY_ORIGINS: Origins = { panes: {}, sessions: {} };

// Was von einem laufenden Agent gemerkt wird, damit er nach seinem Ende noch in der Liste stehen kann
export type LiveAgent = {
  id: string; kind: string; project: string; title: string; cwd: string; home?: string;
  sessionId: string | null; since: number; origin?: Origin; lastActive?: number | null;
  // Über stop_agent mit archive beendet: steht in der App als archiviert
  archived?: boolean;
};
export type Ended = {
  key: string; sessionId: string | null; kind: string; project: string; title: string; cwd: string; home?: string;
  origin?: Origin; since: number; endedAt: number; lastActive: number | null; archived?: boolean;
};

// Herkunft von Sitzungen und ehemalige Agents höchstens so lange und so viele
export const KEEP_MS = 90 * 86_400_000;
export const MAX_ENDED = 200;
// Ein frisch gestartetes Fenster, das herdr noch nicht meldet, bleibt so lange vorgemerkt
const PENDING_MS = 10 * 60_000;

const isOrigin = (o: unknown): o is Origin => typeof o === "string" && (ORIGINS as readonly string[]).includes(o);

// Gelesene Datei prüfen: alles Unbekannte fällt weg, nie ein Absturz wegen einer kaputten Datei
export function cleanOrigins(raw: any): Origins {
  const out: Origins = { panes: {}, sessions: {} };
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries<any>(raw.panes || {})) {
    if (v && isOrigin(v.origin) && Number.isFinite(v.at)) out.panes[k] = { origin: v.origin, at: v.at, sid: typeof v.sid === "string" ? v.sid : null, seen: !!v.seen };
  }
  for (const [k, v] of Object.entries<any>(raw.sessions || {})) {
    if (v && isOrigin(v.origin) && Number.isFinite(v.at)) out.sessions[k] = { origin: v.origin, at: v.at };
  }
  return out;
}

// Nach einem Neustart der App: Fenster mit bekannter Sitzung vergessen. Ihre Herkunft steht an der Sitzung, und nach
// einem Neustart von herdr könnte dieselbe Fenster-ID einem anderen Agent gehören.
export function restartOrigins(o: Origins): Origins {
  const panes = Object.fromEntries(Object.entries(o.panes).filter(([, p]) => !(p.seen && p.sid)));
  return { panes, sessions: o.sessions };
}

export function noteOrigin(o: Origins, pane: string, origin: Origin, now: number): Origins {
  return { panes: { ...o.panes, [pane]: { origin, at: now, sid: null, seen: false } }, sessions: o.sessions };
}

export function originOf(o: Origins, a: { id: string; sessionId: string | null }): Origin | undefined {
  if (a.sessionId && o.sessions[a.sessionId]) return o.sessions[a.sessionId].origin;
  return o.panes[a.id]?.origin;
}

// Nach jedem Stand von herdr: Sitzungen der vorgemerkten Fenster übernehmen, Fenster, die es nicht mehr gibt, vergessen
// (die Herkunft bleibt über die Sitzung erhalten), alte Sitzungen nach KEEP_MS vergessen. Gibt dasselbe Objekt zurück,
// wenn sich nichts ändert.
export function syncOrigins(o: Origins, agents: { id: string; sessionId: string | null }[], now: number): Origins {
  const by = new Map(agents.map(a => [a.id, a]));
  let changed = false;
  const panes: Record<string, PaneOrigin> = {};
  const sessions = { ...o.sessions };
  for (const [id, p] of Object.entries(o.panes)) {
    const a = by.get(id);
    if (!a) {
      // Noch nie gesehen und frisch: herdr meldet das Fenster gleich
      if (!p.seen && now - p.at < PENDING_MS) panes[id] = p; else changed = true;
      continue;
    }
    let np = p;
    if (!p.seen) np = { ...np, seen: true };
    // Neue Sitzung im selben Fenster (/clear): die Herkunft gilt auch für sie
    if (a.sessionId && a.sessionId !== p.sid) np = { ...np, sid: a.sessionId };
    if (a.sessionId && !sessions[a.sessionId]) { sessions[a.sessionId] = { origin: p.origin, at: now }; changed = true; }
    if (np !== p) changed = true;
    panes[id] = np;
  }
  for (const [sid, s] of Object.entries(sessions)) {
    if (now - s.at > KEEP_MS) { delete sessions[sid]; changed = true; }
  }
  return changed ? { panes, sessions } : o;
}

export const endedKey = (a: { id: string; sessionId: string | null; since: number }) => a.sessionId ? "s:" + a.sessionId : "p:" + a.id + ":" + a.since;

// Agents, die seit dem letzten Stand verschwunden sind, vorn in die Liste. Dieselbe Sitzung steht nur einmal da (die
// neueste); höchstens MAX_ENDED Einträge und nichts älter als KEEP_MS.
export function recordEnded(list: Ended[], prev: LiveAgent[], cur: { id: string; sessionId: string | null }[], now: number): Ended[] {
  const curIds = new Set(cur.map(a => a.id));
  const gone = prev.filter(a => !curIds.has(a.id));
  if (!gone.length) return pruneEnded(list, now);
  const fresh: Ended[] = gone.map(a => ({
    key: endedKey(a), sessionId: a.sessionId, kind: a.kind || "claude", project: a.project, title: a.title || a.project,
    cwd: a.cwd, ...(a.home && a.home !== a.cwd ? { home: a.home } : {}), ...(a.origin ? { origin: a.origin } : {}),
    since: a.since, endedAt: now, lastActive: a.lastActive ?? null, ...(a.archived ? { archived: true } : {}),
  }));
  const keys = new Set(fresh.map(e => e.key));
  return pruneEnded([...fresh, ...list.filter(e => !keys.has(e.key))], now);
}

export function pruneEnded(list: Ended[], now: number): Ended[] {
  const out = list.filter(e => now - e.endedAt <= KEEP_MS).slice(0, MAX_ENDED);
  return out.length === list.length ? list : out;
}

export function forgetEnded(list: Ended[], key: string): Ended[] {
  return list.filter(e => e.key !== key);
}

// Für die App: was gerade wieder läuft oder schläft, steht dort schon und fehlt hier
export function visibleEnded(list: Ended[], running: (string | null)[], sleeping: string[]): Ended[] {
  const busy = new Set([...running, ...sleeping].filter(Boolean) as string[]);
  return list.filter(e => !e.sessionId || !busy.has(e.sessionId));
}

// Gelesene Datei prüfen (history.json)
export function cleanEnded(raw: unknown): Ended[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e: any) => e && typeof e.key === "string" && typeof e.project === "string" && typeof e.cwd === "string" && Number.isFinite(e.endedAt))
    .map((e: any) => ({
      key: e.key, sessionId: typeof e.sessionId === "string" ? e.sessionId : null, kind: typeof e.kind === "string" ? e.kind : "claude",
      project: e.project, title: typeof e.title === "string" ? e.title : e.project, cwd: e.cwd,
      ...(typeof e.home === "string" ? { home: e.home } : {}), ...(isOrigin(e.origin) ? { origin: e.origin } : {}),
      since: Number(e.since) || 0, endedAt: e.endedAt, lastActive: Number.isFinite(e.lastActive) ? e.lastActive : null,
      ...(e.archived === true ? { archived: true } : {}),
    }));
}

export function cleanLive(raw: unknown): LiveAgent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((a: any) => a && typeof a.id === "string" && typeof a.project === "string" && typeof a.cwd === "string")
    .map((a: any) => ({
      id: a.id, kind: typeof a.kind === "string" ? a.kind : "claude", project: a.project, title: typeof a.title === "string" ? a.title : "",
      cwd: a.cwd, ...(typeof a.home === "string" ? { home: a.home } : {}), sessionId: typeof a.sessionId === "string" ? a.sessionId : null,
      since: Number(a.since) || 0, ...(isOrigin(a.origin) ? { origin: a.origin } : {}), lastActive: Number.isFinite(a.lastActive) ? a.lastActive : null,
    }));
}

// Schlüssel zum Erkennen, ob sich die laufenden Agents geändert haben (Titel ändern sich laufend, zählen hier nicht)
export function liveKey(l: LiveAgent[]): string {
  return l.map(a => a.id + "|" + (a.sessionId || "") + "|" + (a.origin || "")).sort().join(",");
}
