// Register der autonomen Agents (mcp-autonomous.json): gestartet mit "Autonom" (App oder start_agent mit autonomous) oder
// später eingeschaltet (App, set_autonomous). Die App beendet sie nach end_session oder, sobald ihr PR gemergt ist.
export type AutoAgent = { pane: string; project: string; at: number };

export const cleanAuto = (v: unknown): AutoAgent[] =>
  (Array.isArray(v) ? v : []).filter((x: any) => x && typeof x.pane === "string" && x.pane && Number.isFinite(x.at))
    .map((x: any) => ({ pane: x.pane, project: typeof x.project === "string" ? x.project : "", at: x.at }));

export const isAuto = (list: AutoAgent[], pane: string) => list.some(x => x.pane === pane);

// Ein- oder austragen; ein Agent steht höchstens einmal drin
export function setAuto(list: AutoAgent[], a: { id: string; project: string }, on: boolean, now: number): AutoAgent[] {
  const rest = list.filter(x => x.pane !== a.id);
  return on ? [...rest, { pane: a.id, project: a.project, at: now }] : rest;
}

// Verschwundene Fenster austragen; frisch eingetragene (unter einer Minute) bleiben, bis der Agent im Stand auftaucht
export function pruneAuto(list: AutoAgent[], live: Set<string>, now: number): AutoAgent[] {
  const next = list.filter(x => live.has(x.pane) || now - x.at <= 60_000);
  return next.length === list.length ? list : next;
}
