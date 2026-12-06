// Claude Code beim ersten Start ohne Rückfragen: Nach der Anmeldung über die App ("claude auth login") fehlt die
// abgeschlossene Einrichtung, dann zeigt Claude im Fenster erst die Theme-Auswahl. hasCompletedOnboarding reicht;
// ein Theme schreibt Claude beim Start nicht zurück, es hier zu setzen hieße, die Datei vor jedem Start neu zu schreiben
// (während laufende Sitzungen sie ebenfalls schreiben).
// Vertrauen erbt Claude vom übergeordneten Ordner: ein Eintrag für den Ordner mit den Projekten beantwortet die
// Vertrauensfrage für jedes Repo darunter, auch für fremde (Hooks und MCP-Server aus .claude/ liefen ohne Rückfrage).
// Deshalb nur mit der Einstellung "Ordner-Vertrauen selbst bestätigen" (trustRoot). Ist sie aus, nimmt die App das
// Vertrauen für genau diesen Ordner wieder heraus (frühere Versionen haben es immer gesetzt); die Frage erscheint dann
// je Projekt als Karte. Nur fehlende Angaben werden ergänzt; eine Datei, die sich nicht lesen lässt, bleibt unberührt.
import { readFileSync, writeFileSync, renameSync, chmodSync } from "fs";
import { join } from "path";

export function prepareClaude(home: string, projectsRoot: string, trustRoot = false): boolean {
  const f = join(home, ".claude.json");
  let d: any = {};
  try { d = JSON.parse(readFileSync(f, "utf8")); } catch (e: any) { if (e?.code !== "ENOENT") return false; }
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  let changed = false;
  if (d.hasCompletedOnboarding !== true) { d.hasCompletedOnboarding = true; changed = true; }
  if (projectsRoot) {
    const projects = d.projects && typeof d.projects === "object" ? d.projects : null;
    const p = projects && projects[projectsRoot] && typeof projects[projectsRoot] === "object" ? projects[projectsRoot] : null;
    if (trustRoot) {
      if (!d.projects || typeof d.projects !== "object") d.projects = {};
      const q = p || (d.projects[projectsRoot] = {});
      if (q.hasTrustDialogAccepted !== true) { q.hasTrustDialogAccepted = true; changed = true; }
    } else if (p && p.hasTrustDialogAccepted === true) { p.hasTrustDialogAccepted = false; changed = true; }
  }
  if (!changed) return false;
  try {
    writeFileSync(f + ".herdr-tmp", JSON.stringify(d, null, 2), { mode: 0o600 });
    renameSync(f + ".herdr-tmp", f);
    try { chmodSync(f, 0o600); } catch {}
    return true;
  } catch { return false; }
}
