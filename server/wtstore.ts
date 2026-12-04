// Register der Worktrees, die die App für parallele Agents angelegt hat. Reines Modul ohne Datei- und Git-Zugriff:
// Laden/Speichern und die Git-Aufrufe (check, remove) kommen von außen.
import type { Saved } from "./worktree.ts";
import type { CostReport } from "./costs.ts";
import { basename } from "path";

export type WtEntry = {
  name: string; dir: string; branch: string; main: string; created: boolean; at: number;
  freeSince: number | null; blocked: string | null; checkedAt: number; removedAt: number | null;
};

// Frist zum Rückgängigmachen, bevor ein freier Worktree aufgeräumt wird
export const UNDO_MS = 120_000;
// Blockierte Einträge höchstens alle 10 Minuten neu prüfen (git ist nicht umsonst)
export const RECHECK_MS = 600_000;
const KEEP_MS = 90 * 86_400_000;

// Auf Ordnergrenzen achten: "/s/app" darf nie "/s/app-feat" treffen
const inside = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");

export function ownerOf(entries: WtEntry[], path: string): WtEntry | null {
  return entries.find(e => !e.removedAt && inside(path, e.dir)) || null;
}

// Auch entfernte Einträge: Kosten und alte Sitzungen liegen weiter im alten Ordner
export function mainOf(entries: WtEntry[], path: string): string | null {
  return entries.find(e => inside(path, e.dir))?.main || null;
}

export function usedDirs(paths: string[], entries: WtEntry[]): Set<string> {
  const used = new Set<string>();
  for (const p of paths) { const e = ownerOf(entries, p); if (e) used.add(e.dir); }
  return used;
}

export function markFree(entries: WtEntry[], used: Set<string>, now: number): boolean {
  let changed = false;
  for (const e of entries) {
    if (e.removedAt) continue;
    if (used.has(e.dir)) { if (e.freeSince !== null) { e.freeSince = null; changed = true; } }
    else if (e.freeSince === null) { e.freeSince = now; changed = true; }
  }
  return changed;
}

export function due(entries: WtEntry[], now: number): WtEntry[] {
  return entries.filter(e => !e.removedAt && e.freeSince !== null && now - e.freeSince >= UNDO_MS &&
    (e.checkedAt < e.freeSince || (!!e.blocked && now - e.checkedAt >= RECHECK_MS)));
}

// Nacheinander, damit nie mehrere git-Prozesse zugleich laufen. Im Zweifel bleibt der Eintrag stehen.
export async function sweep(entries: WtEntry[], now: number,
  d: { check: (e: WtEntry) => Promise<Saved>; remove: (e: WtEntry, ownCommits: number) => Promise<void> }): Promise<boolean> {
  const list = due(entries, now);
  for (const e of list) {
    e.checkedAt = now;
    try {
      const s = await d.check(e);
      if (!s.saved) { e.blocked = s.reason || "Prüfung fehlgeschlagen"; continue; }
      await d.remove(e, s.ownCommits);
      e.blocked = null; e.removedAt = now;
    } catch { e.blocked = "Prüfung fehlgeschlagen"; }
  }
  return list.length > 0;
}

export function prune(entries: WtEntry[], now: number): WtEntry[] {
  return entries.filter(e => !e.removedAt || now - e.removedAt < KEEP_MS);
}

// Kosten: App-Worktrees zählen zum Hauptprojekt, auch entfernte (die Verläufe liegen weiter unter dem alten Ordner).
// Sitzungen behalten ihren Ordner (Fortsetzen braucht ihn), nur der Projektname wechselt. Die Tagesliste kennt nur Namen.
export function costsByMain(r: CostReport, entries: WtEntry[], canon: (p: string) => string = p => p): CostReport {
  const mainFor = (cwd: string) => cwd ? mainOf(entries, canon(cwd)) : null;
  const byName = (n: string) => { const e = entries.find(x => x.name === n); return e ? basename(e.main) : n; };
  const byCost = <T extends { cost: number }>(a: T, b: T) => b.cost - a.cost;
  const proj = new Map<string, CostReport["byProject"][number]>();
  for (const x of r.byProject) {
    const mn = mainFor(x.cwd);
    const y = mn ? { ...x, project: basename(mn), cwd: mn } : { ...x };
    const cur = proj.get(y.project);
    if (cur) { cur.cost += y.cost; cur.msgs += y.msgs; if (!cur.cwd) cur.cwd = y.cwd; } else proj.set(y.project, y);
  }
  const byDay = r.byDay.map(d => {
    const m = new Map<string, number>();
    for (const t of d.top) { const k = byName(t.project); m.set(k, (m.get(k) || 0) + t.cost); }
    return { ...d, top: [...m].map(([project, cost]) => ({ project, cost })).sort(byCost).slice(0, 3) };
  });
  const bySession = r.bySession.map(x => { const mn = mainFor(x.cwd); return mn ? { ...x, project: basename(mn) } : x; });
  return { ...r, byDay, byProject: [...proj.values()].sort(byCost), bySession };
}
