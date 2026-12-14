// Chat zeigt Terminal statt Verlauf: Findet die App zu einem Agent mit Sitzung keinen lesbaren Verlauf, zeigt der Chat
// den rohen Bildschirm (Rückfall). Das soll nicht still passieren: die App liest den Verlauf sofort neu ein, die Seite
// fragt in kurzen Abständen nach, und jeder Vorfall landet mit Agent, Version und Rohdaten-Ausschnitt in
// <Zustandsordner>/chat-fallbacks.jsonl (die letzten 200) und im Server-Log, damit sich solche Fälle nachvollziehen lassen.
import { existsSync, mkdirSync, readFileSync } from "fs";
import { dirname } from "path";
import { writeAtomic } from "./atomic.ts";

// transcript-missing: keine Verlaufsdatei zur Sitzung gefunden; parse-failed: Datei da, aber nicht lesbar
export type FallbackReason = "transcript-missing" | "parse-failed";
export type Incident = {
  at: string; reason: FallbackReason; pane: string; kind: string; version: string; project: string; status: string;
  cwd: string; home?: string; sessionId: string;
  expected: string[];   // geprüfte Pfade der Verlaufsdatei
  screen: string;       // Ausschnitt des Bildschirms, den der Chat statt des Verlaufs zeigt
  transcript?: string;  // Ende der Verlaufsdatei, wenn sie da ist, aber nicht lesbar war
};

// Rückfall, der nicht sein sollte: Sitzung bekannt, kein Verlauf, und der Chat zeigt tatsächlich den Bildschirm.
// Neue Sitzungen ohne Nachricht (Startbildschirm, Claude schreibt die Datei erst mit der ersten Nachricht) sind keiner.
export function fallbackReason(o: { sessionId: string | null; hasInfo: boolean; fileFound: boolean; screen: string | null; welcome: boolean }): FallbackReason | null {
  if (o.hasInfo || !o.sessionId || !o.screen || !o.screen.trim() || o.welcome) return null;
  return o.fileFound ? "parse-failed" : "transcript-missing";
}

// Letzte Zeilen mit Inhalt, ohne Steuerzeichen, höchstens max Zeichen
export function excerpt(s: string, lines = 40, max = 4000): string {
  const t = String(s || "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").replace(/\s+$/, "");
  const out = t.split("\n").map(l => l.replace(/\s+$/, "")).slice(-lines).join("\n").replace(/^\n+/, "");
  return out.length > max ? out.slice(out.length - max) : out;
}

export class ChatFallbacks {
  private seen = new Map<string, number>();
  constructor(private file: string, private log: (msg: string) => void = m => console.warn(m), private keep = 200, private quietMs = 10 * 60_000) {}

  // true, wenn neu protokolliert; derselbe Vorfall (Pane, Sitzung, Grund) höchstens alle 10 Minuten
  record(i: Omit<Incident, "at">, now = Date.now()): boolean {
    const k = i.pane + "|" + i.sessionId + "|" + i.reason, t = this.seen.get(k);
    if (t !== undefined && now - t < this.quietMs) return false;
    this.seen.set(k, now);
    if (this.seen.size > 500) for (const [key, at] of this.seen) if (now - at >= this.quietMs) this.seen.delete(key);
    const inc: Incident = { at: new Date(now).toISOString(), ...i, screen: excerpt(i.screen), ...(i.transcript ? { transcript: i.transcript.slice(-2000) } : {}) };
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const old = existsSync(this.file) ? readFileSync(this.file, "utf8").split("\n").filter(Boolean) : [];
      writeAtomic(this.file, [...old, JSON.stringify(inc)].slice(-this.keep).join("\n") + "\n", 0o600);
    } catch {}
    this.log("Chat zeigt Terminal statt Verlauf (" + i.reason + "): " + i.kind + (i.version ? " " + i.version : "") + ", " + i.project + " [" + i.pane + "], Sitzung " + i.sessionId +
      ", Ordner " + i.cwd + (i.home && i.home !== i.cwd ? " (Start " + i.home + ")" : "") + ", Bildschirm: " + JSON.stringify(excerpt(i.screen, 4, 300)));
    return true;
  }

  list(): Incident[] {
    try { return readFileSync(this.file, "utf8").split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; }
  }
}
