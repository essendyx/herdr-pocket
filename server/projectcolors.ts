// Farbe je Projekt für den Kasten in der Agent-Liste (project-colors.json: Projektname -> Nummer der Farbe, die Farben selbst
// stehen in web/app/list.js). Ein Projekt bekommt sie beim ersten Auftauchen und behält sie. Aus dem Namen berechnet hätten
// schon bei wenigen Projekten zwei dieselbe; so wiederholt sich eine Farbe erst, wenn alle vergeben sind.
export const PROJECT_COLORS = 30;

export function projectColors(saved: unknown, save: (all: Record<string, number>) => void) {
  const slots = new Map<string, number>();
  if (saved && typeof saved === "object" && !Array.isArray(saved))
    for (const [k, v] of Object.entries(saved)) if (Number.isInteger(v) && v >= 0 && v < PROJECT_COLORS) slots.set(k, v);
  return (project: string): number => {
    const known = slots.get(project);
    if (known !== undefined) return known;
    // Die am seltensten vergebene Farbe, bei Gleichstand die erste: benachbarte Nummern unterscheiden sich am stärksten
    const used = new Array(PROJECT_COLORS).fill(0);
    for (const n of slots.values()) used[n]++;
    const slot = used.indexOf(Math.min(...used));
    slots.set(project, slot);
    try { save(Object.fromEntries(slots)); } catch (e) { console.error("Projektfarben speichern:", e); }
    return slot;
  };
}
