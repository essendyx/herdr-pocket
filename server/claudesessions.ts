// Welche Claude-Sitzung läuft gerade in welchem Fenster?
// herdr kennt die Sitzung nur aus dem SessionStart-Hook und behält die zuerst gemeldete. Claude wechselt die Sitzung aber
// auch ohne neuen Prozess: bei /branch, und wenn es sich beim Start selbst neu startet (Wechsel der Oberfläche auf
// "flicker-free"). Dann zeigt die App den alten oder gar keinen Verlauf. Claude selbst führt je laufendem Prozess eine
// Datei ~/.claude/sessions/<pid>.json mit der aktuellen Sitzung; die ist maßgeblich, solange der Prozess lebt.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export type PaneSession = { sid: string; pid: number };

// proc: Wurzel von /proc (Tests bauen eines nach); socket: nur Prozesse dieses herdr (wie paneAgentPids)
export function claudePaneSessions(home = homedir(), proc = "/proc", socket?: string): Map<string, PaneSession> {
  const out = new Map<string, PaneSession & { start: number }>();
  const dir = join(home, ".claude", "sessions");
  let files: string[] = [];
  try { files = readdirSync(dir).filter(f => /^\d+\.json$/.test(f)); } catch { return new Map(); }
  for (const f of files) {
    let d: any;
    try { d = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { continue; }
    const pid = Number(d?.pid);
    if (!pid || typeof d.sessionId !== "string" || !d.sessionId || (d.kind && d.kind !== "interactive")) continue;
    let env: string[], stat: string;
    try { env = readFileSync(`${proc}/${pid}/environ`, "utf8").split("\0"); stat = readFileSync(`${proc}/${pid}/stat`, "utf8"); } catch { continue; }
    // Startzeit des Prozesses (Feld 22 in /proc/<pid>/stat): eine Datei eines beendeten Claude, dessen PID neu vergeben ist, zählt nicht
    const start = Number(stat.replace(/^.*\) /, "").split(" ")[19]) || 0;
    if (d.procStart != null && String(d.procStart) !== String(start)) continue;
    const pane = env.find(e => e.startsWith("HERDR_PANE_ID="))?.slice(14);
    if (!pane) continue;
    const sock = env.find(e => e.startsWith("HERDR_SOCKET_PATH="));
    if (socket && sock && sock !== "HERDR_SOCKET_PATH=" + socket) continue;
    // Mehrere Claude im selben Fenster (der Agent ruft selbst claude auf): der zuerst gestartete ist der Agent des Fensters
    const had = out.get(pane);
    if (!had || start < had.start) out.set(pane, { sid: d.sessionId, pid, start });
  }
  return new Map([...out].map(([k, v]) => [k, { sid: v.sid, pid: v.pid }]));
}

// Für den Poller (jede Sekunde): höchstens alle 3 s neu lesen
let cache: { at: number; map: Map<string, PaneSession> } | null = null;
export function claudePaneSession(pane: string, socket?: string, now = Date.now()): string | null {
  if (!cache || now - cache.at > 3000) cache = { at: now, map: claudePaneSessions(homedir(), "/proc", socket) };
  return cache.map.get(pane)?.sid ?? null;
}

// Von der App gestartete Claude-Sitzungen laufen mit der klassischen Oberfläche ("tui": "default", früher "classic",
// das lehnt Claude Code seit 2.1.345 als ungültig ab und ignoriert es). Die neue Vollbild-Oberfläche
// ("flicker-free", Einstellung "tui": "fullscreen") zeichnet den Bildschirm anders, die App erkennt darin Fragen,
// Freigaben und Menüs nicht. Claude schaltet sie je Konto von selbst ein und schreibt das in die eigenen Einstellungen;
// --settings mit dieser Datei hat Vorrang und lässt die Einstellungen des Nutzers unberührt.
export function classicTuiSettings(stateDir: string): string | null {
  const f = join(stateDir, "claude-tui.json");
  // herdr tippt den Befehl in die Shell: ein Pfad mit Leerzeichen oder Sonderzeichen ginge kaputt, dann lieber ohne
  if (!/^[\w./-]+$/.test(f)) return null;
  try { mkdirSync(stateDir, { recursive: true }); writeFileSync(f, JSON.stringify({ tui: "default" }) + "\n"); return f; } catch { return null; }
}
