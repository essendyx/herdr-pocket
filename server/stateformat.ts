// Datenformat des Zustandsordners (Aufträge, Einstellungen, Telegram …). Zurück auf eine ältere Version geht nur,
// wenn deren Code das Format der vorhandenen Daten noch lesen kann.
//
// STATE_FORMAT hochzählen, sobald eine Änderung Daten so speichert, dass eine ältere Version sie falsch liest oder
// nicht mehr startet (Feld umbenannt, Bedeutung geändert, Datei ersetzt). Neue, optionale Felder brauchen das nicht.
// Die Zahl muss als "export const STATE_FORMAT = <Zahl>;" stehen: der Rücksprung liest sie per Text aus dem Release.
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";

export const STATE_FORMAT = 0;
const FILE = "state-format.json";

// Format der Daten im Ordner: höchstes Format, mit dem je eine Version hier geschrieben hat (fehlt die Datei: 0)
export function stateFormat(dir: string): number {
  try { const n = Number(JSON.parse(readFileSync(join(dir, FILE), "utf8")).format); return Number.isInteger(n) && n > 0 ? n : 0; }
  catch { return 0; }
}

// Beim Start: Format vermerken. Nie herabsetzen, auch wenn eine ältere Version läuft.
export function markStateFormat(dir: string, own = STATE_FORMAT): void {
  if (!existsSync(dir)) return;
  const cur = stateFormat(dir);
  if (own > cur || (own === cur && !existsSync(join(dir, FILE)))) writeAtomic(join(dir, FILE), JSON.stringify({ format: Math.max(own, cur) }) + "\n", 0o600);
}

// Format aus dem Quelltext einer Version lesen; Versionen ohne diese Datei haben Format 0
export function formatOfSource(src: string | null): number {
  const m = src ? /export const STATE_FORMAT\s*=\s*(\d+)\s*;/.exec(src) : null;
  return m ? Number(m[1]) : 0;
}
