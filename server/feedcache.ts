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

// Fenster des Chats: so viele Einträge vom Ende schickt /feed (Vorgabe 300, in Schritten von 300 bis höchstens 6000).
// more: es gibt ältere, die ein größeres Fenster noch liefert; am Höchstwert nicht mehr, sonst lüde der Knopf nichts nach
export const FEED_STEP = 300, FEED_MAX = 6000;
export function feedPage<T>(all: T[], v: string | null): { feed: T[]; more: boolean } {
  const q = Math.floor(Number(v));
  const n = Number.isFinite(q) && q > FEED_STEP ? Math.min(q, FEED_MAX) : FEED_STEP;
  return { feed: all.slice(-n), more: all.length > n && n < FEED_MAX };
}
