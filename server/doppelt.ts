// Doppelte Nachrichten abfangen: Doppelklick, ein Knopf, der nach dem Neuzeichnen wieder frei ist, oder ein wiederholter
// Tipp, weil die Antwort auf sich warten ließ. Dieselbe Nachricht an denselben Agent zählt innerhalb von FENSTER ms nur einmal.
export const FENSTER = 5000;

export class Doppelsperre {
  private zuletzt = new Map<string, number>();
  constructor(private fenster = FENSTER) {}
  // true beim ersten Mal, false für eine Wiederholung im Fenster
  erstmals(agent: string, text: string, jetzt = Date.now()): boolean {
    for (const [k, t] of this.zuletzt) if (jetzt - t >= this.fenster) this.zuletzt.delete(k);
    const k = agent + "\u0000" + text.trim();
    if (this.zuletzt.has(k)) return false;
    this.zuletzt.set(k, jetzt);
    return true;
  }
  // Zustellung gescheitert: ein neuer Versuch derselben Nachricht soll durchgehen
  vergessen(agent: string, text: string) { this.zuletzt.delete(agent + "\u0000" + text.trim()); }
}
