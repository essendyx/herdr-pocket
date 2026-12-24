// Verlaufsdaten je Pane, gültig nur für dieselbe Datei (key: Agent-Art, Ordner, Sitzung) mit derselben Änderungszeit.
// Die Änderungszeit allein reicht nicht: beim /clear schreibt Claude die letzte Zeile der alten und die erste der neuen
// Verlaufsdatei im selben Zeittakt, beide haben dann genau dieselbe mtime, und der Chat zeigte weiter den alten Verlauf.
export class FeedCache<T> {
  readonly map = new Map<string, { key: string; mtime: number; info: T }>();
  get(pane: string, key: string, mtime: number): { info: T } | undefined {
    const c = this.map.get(pane);
    return c && c.key === key && c.mtime === mtime ? { info: c.info } : undefined;
  }
  set(pane: string, key: string, mtime: number, info: T) { this.map.set(pane, { key, mtime, info }); }
}

// Seiten des Chats: /feed schickt die letzten FEED_STEP Einträge, mit ?before=<Stelle> die Seite davor, bis zum Anfang.
// from ist die Stelle des ersten Eintrags im ganzen Verlauf; daran setzt der Chat Seiten und neues Ende zusammen.
export const FEED_STEP = 300;
export function feedPage<T>(all: T[], before: string | null): { feed: T[]; from: number; more: boolean } {
  const b = before === null || !/^\d+$/.test(before) ? all.length : Math.min(Number(before), all.length);
  const from = Math.max(0, b - FEED_STEP);
  return { feed: all.slice(from, b), from, more: from > 0 };
}
