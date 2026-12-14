// Push mit Fazit für die Fernsteuerung (MCP): start_agent und send_message mit notify sowie watch_agent merken sich einen
// Agent; ist er das nächste Mal fertig oder wartet er auf den Nutzer, geht eine Mitteilung mit einem kurzen Fazit
// (agent_summary) aufs Handy, auch wenn Mitteilungen für "fertig" sonst aus sind. Danach ist die Wache erledigt.
// Reines Modul: Speichern (mcp-watch.json) und Senden kommen von außen.
import type { Status } from "./model.ts";

export type Watch = { pane: string; project: string; at: number };
export const WATCH_MAX = 100;
// Eine Wache hält höchstens einen Tag
const TTL = 86_400_000;

export function cleanWatches(raw: unknown): Watch[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((w: any) => w && typeof w.pane === "string" && typeof w.project === "string" && Number.isFinite(w.at))
    .map((w: any) => ({ pane: w.pane, project: w.project, at: w.at })).slice(0, WATCH_MAX);
}

// Neue Wache ersetzt eine alte desselben Agents
export function addWatch(list: Watch[], w: Watch): Watch[] {
  return [w, ...list.filter(x => x.pane !== w.pane)].slice(0, WATCH_MAX);
}

export const watchOf = (list: Watch[], pane: string) => list.find(x => x.pane === pane);
// Meldet die Wache diesen Wechsel? Fertig oder wartet auf den Nutzer
export const watchFires = (w: Watch | undefined, to: Status) => !!w && (to === "blocked" || to === "done");
// Nach dem Senden ist die Wache erledigt
export const afterFire = (list: Watch[], w: Watch) => list.filter(x => x.pane !== w.pane);

// Agents, die es nicht mehr gibt, und abgelaufene Wachen vergessen; dasselbe Objekt, wenn sich nichts ändert.
// Nur mit einem gültigen Stand von herdr aufrufen, sonst gingen alle Wachen verloren
export function pruneWatches(list: Watch[], panes: Set<string>, now: number): Watch[] {
  const out = list.filter(w => panes.has(w.pane) && now - w.at <= TTL);
  return out.length === list.length ? list : out;
}

// Fazit für die Mitteilung: die ersten Zeilen der Zusammenfassung ohne Markdown-Reste, höchstens max Zeichen
export function fazit(lines: string[], max = 240): string {
  const t = lines.map(l => l.replace(/^[-*•\s]+/, "").replace(/\*\*|__|`/g, "").trim()).filter(Boolean).slice(0, 4).join("\n");
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}
